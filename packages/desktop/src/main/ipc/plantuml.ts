import { spawn } from 'child_process'
import { existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { isExecutableFile } from 'common/filesystem'
import { resolveCommand } from '../utils/resolveCommand'
import type { ExternalDiagramResult } from '@shared/types/ipc'

/**
 * PlantUML rendering in the main process — local first, public server second.
 *
 * PlantUML is a Java program: the renderer has no way to draw it, and the
 * public `www.plantuml.com` service that used to be the only path needs the
 * network and hands the diagram source to a third party. This module runs the
 * same jar the md2slides thin host uses (`java -jar plantuml.jar -t… -pipe`),
 * so a machine with the jar and a Java 11+ runtime never touches the network.
 * Callers fall back to the public server when this returns `{ok:false}`.
 *
 * Two environment traps are handled here, both learned from
 * `packages/md2slides/host/thin/plantuml.js`:
 *
 *  1. Recent PlantUML needs Java 11+. The `java` on PATH is often still 8
 *     (`UnsupportedClassVersionError`), so candidates are probed for their
 *     version and the first one that is new enough wins.
 *  2. PlantUML reaches into `java.desktop` internals (`PngIOMetadata` →
 *     `com.sun.imageio.plugins.png.PNGMetadata`). The module system hides them
 *     since Java 9 (`IllegalAccessError`) unless `--add-exports` says so.
 *
 * Output formats mirror the Graphviz module: `svg` for the editor preview
 * (vector, scales without pixelation) and `png` for the deck / export chain
 * (a frozen bitmap is what IR and python-pptx need).
 */

const OUTPUT_LIMIT = 16 * 1024 * 1024
const RENDER_TIMEOUT = 30000
const DETECT_TIMEOUT = 10000
const DETECTION_TTL = 10000
const MIN_JAVA_MAJOR = 11
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const javaExeName = (): string => (process.platform === 'win32' ? 'java.exe' : 'java')

/** `JAVA_HOME` may point at the JDK root or straight at its `bin`. */
const javaInHome = (home: string): string =>
  /[\\/]bin$/.test(home) ? join(home, javaExeName()) : join(home, 'bin', javaExeName())

/**
 * Where a bundled jar can live. Packaged builds get it through
 * electron-builder's `extraResources` (`from: resources` → `to: resources`,
 * and `process.resourcesPath` already ends in `resources`), dev builds read
 * the gitignored `packages/desktop/resources/`. The workspace sibling is the
 * same pinned jar the md2slides thin host downloads, so a clone that already
 * ran `npm run fetch:plantuml` there works without a second download.
 */
const bundledJarCandidates = (): string[] => {
  const root = app.isPackaged ? process.resourcesPath : app.getAppPath()
  return [
    join(root, 'resources', 'plantuml.jar'),
    join(root, '..', 'md2slides', 'host', 'lib', 'plantuml.jar')
  ]
}

/** JetBrains IDEs ship a JetBrains Runtime (11+) that is not on PATH. */
const jetbrainsJavaCandidates = (): string[] => {
  if (process.platform !== 'win32') return []
  const roots = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.SystemDrive ? `${process.env.SystemDrive}\\Program Files` : '',
    'C:\\Program Files',
    'D:\\Program Files'
  ].filter((value): value is string => !!value)

  const found: string[] = []
  for (const root of [...new Set(roots)]) {
    const jetbrains = join(root, 'JetBrains')
    if (!existsSync(jetbrains)) continue
    try {
      for (const entry of readdirSync(jetbrains, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const candidate = join(jetbrains, entry.name, 'jbr', 'bin', javaExeName())
        if (isExecutableFile(candidate)) found.push(candidate)
      }
    } catch {
      // An unreadable install root is not a reason to fail detection.
    }
  }
  return found
}

/** The JDK the Code Execution panel configures — one Java per machine. */
const configuredJdkHome = (config: PlantumlConfig): string => config.jdkHome.trim()

/**
 * A configured path is an instruction: when it is set but unusable we do not
 * quietly run a different jar the user did not name (same rule as
 * `resolveDotBinary`). An empty path means "find one" — `PLANTUML_JAR`, then
 * the bundled copies.
 */
export const resolvePlantumlJar = (configured: string): string | null => {
  const override = configured.trim()
  if (override) return existsSync(override) ? override : null

  const fromEnv = (process.env.PLANTUML_JAR ?? '').trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv

  return bundledJarCandidates().find(existsSync) ?? null
}

/** `java -version` writes to stderr; both streams are read. "1.8" → 8, "21.0.2" → 21. */
const javaMajorOf = (text: string): number => {
  const match = /version "(?:1\.)?(\d+)/.exec(text)
  return match ? Number(match[1]) : 0
}

const probeJava = (binary: string): Promise<number> =>
  new Promise((resolve) => {
    const child = spawn(binary, ['-version'], { windowsHide: true })
    let output = ''
    let settled = false

    const finish = (major: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(major)
    }

    const timer = setTimeout(() => {
      child.kill()
      finish(0)
    }, DETECT_TIMEOUT)

    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.on('error', () => finish(0))
    child.on('close', () => finish(javaMajorOf(output)))
  })

export interface JavaRuntime {
  bin: string
  major: number
}

let javaCache: { key: string; runtime: JavaRuntime | null; at: number } | null = null

/**
 * Pick a Java that can actually run PlantUML (11+). Candidates, in order:
 * the configured path, `PLANTUML_JAVA`, `JAVA_HOME`, the Code Execution
 * panel's `java.JAVA_HOME`, a JetBrains Runtime, then PATH.
 *
 * A configured path that is unusable resolves to null rather than falling
 * through to another runtime the user did not name. Detection is cached
 * briefly: probing spawns a process per candidate and the preview re-renders
 * on every keystroke, while a short TTL still lets a newly installed JDK be
 * found without a restart.
 */
export const resolveJavaRuntime = async(config: PlantumlConfig): Promise<JavaRuntime | null> => {
  const override = config.javaPath.trim()
  const jdkHome = configuredJdkHome(config)
  const key = `${override}\u0000${jdkHome}\u0000${process.env.PLANTUML_JAVA ?? ''}\u0000${process.env.JAVA_HOME ?? ''}`
  const now = Date.now()
  if (javaCache && javaCache.key === key && now - javaCache.at < DETECTION_TTL) {
    return javaCache.runtime
  }

  let runtime: JavaRuntime | null = null
  if (override) {
    const major = isExecutableFile(override) ? await probeJava(override) : 0
    if (major >= MIN_JAVA_MAJOR) runtime = { bin: override, major }
  } else {
    const candidates: string[] = []
    const push = (value: string | null | undefined): void => {
      const trimmed = (value ?? '').trim()
      if (trimmed) candidates.push(trimmed)
    }

    push(process.env.PLANTUML_JAVA)
    push(process.env.JAVA_HOME ? javaInHome(process.env.JAVA_HOME) : '')
    push(jdkHome ? javaInHome(jdkHome) : '')
    candidates.push(...jetbrainsJavaCandidates())
    push(await resolveCommand('java'))

    for (const binary of [...new Set(candidates)]) {
      if (!isExecutableFile(binary)) continue
      const major = await probeJava(binary)
      if (major >= MIN_JAVA_MAJOR) {
        runtime = { bin: binary, major }
        break
      }
    }
  }

  javaCache = { key, runtime, at: now }
  return runtime
}

/** Authors often write the body without `@startuml` — PlantUML draws nothing without the pair. */
export const wrapPlantumlSource = (source: string): string => {
  const text = String(source ?? '').trim()
  if (!text) throw new Error('The PlantUML block is empty')
  return /@start\w+/.test(text) ? text : `@startuml\n${text}\n@enduml`
}

export interface PlantumlConfig {
  /** Jar to run; empty = `PLANTUML_JAR`, then the bundled copies. */
  jarPath: string
  /** Java executable; empty = auto-detection (needs 11+). */
  javaPath: string
  /** JDK home from the Code Execution panel (`java.JAVA_HOME`); one Java per machine. */
  jdkHome: string
}

let configuredSource: (() => PlantumlConfig) | null = null

/** Read lazily so editing the preference takes effect without a restart. */
export const setPlantumlSource = (source: () => PlantumlConfig): void => {
  configuredSource = source
}

export const plantumlConfig = (): PlantumlConfig =>
  configuredSource?.() ?? { jarPath: '', javaPath: '', jdkHome: '' }

export interface PlantumlDetection {
  ok: boolean
  jar: string
  java: string
  javaMajor: number
  /** Why local rendering is unavailable; empty when `ok`. */
  error: string
}

/** What the settings page shows: which jar / Java local rendering would use. */
export const detectPlantuml = async(
  config: PlantumlConfig = plantumlConfig()
): Promise<PlantumlDetection> => {
  const jar = resolvePlantumlJar(config.jarPath)
  if (!jar) {
    return {
      ok: false,
      jar: '',
      java: '',
      javaMajor: 0,
      error: config.jarPath.trim()
        ? `The configured PlantUML jar does not exist: ${config.jarPath.trim()}`
        : 'No PlantUML jar was found. Run `npm run fetch:plantuml`, or set the jar path in Preferences → Image.'
    }
  }

  const runtime = await resolveJavaRuntime(config)
  if (!runtime) {
    return {
      ok: false,
      jar,
      java: '',
      javaMajor: 0,
      error: config.javaPath.trim()
        ? `The configured Java is not a usable Java ${MIN_JAVA_MAJOR}+ runtime: ${config.javaPath.trim()}`
        : `No Java ${MIN_JAVA_MAJOR}+ runtime was found. Install a recent JDK, or set the java path in Preferences → Image.`
    }
  }

  return { ok: true, jar, java: runtime.bin, javaMajor: runtime.major, error: '' }
}

/**
 * Render a PlantUML diagram with the local jar.
 *
 * A failure is returned as `{ok:false}` — never thrown — so callers can fall
 * back to the public server the same way the Graphviz path falls back to WASM.
 */
export const renderPlantumlLocally = async(
  code: string,
  options: { format?: 'png' | 'svg'; config?: PlantumlConfig }
): Promise<ExternalDiagramResult> => {
  const config = options.config ?? plantumlConfig()
  const format = options.format ?? 'png'
  const isSvg = format === 'svg'

  const detection = await detectPlantuml(config)
  if (!detection.ok) return { ok: false, error: detection.error }

  let source: string
  try {
    source = wrapPlantumlSource(code)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }

  const args: string[] = []
  // Java 8 rejects `--add-exports` outright ("Unrecognized option"), so it is
  // only passed to runtimes that understand it.
  if (detection.javaMajor >= 9) {
    args.push('--add-exports', 'java.desktop/com.sun.imageio.plugins.png=ALL-UNNAMED')
  }
  args.push('-jar', detection.jar, `-t${format}`, '-pipe', '-charset', 'UTF-8')

  return new Promise<ExternalDiagramResult>((resolve) => {
    const child = spawn(detection.java, args, { windowsHide: true })
    const stdout: Buffer[] = []
    let stdoutLength = 0
    let stderr = ''
    let settled = false

    const finish = (result: ExternalDiagramResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      child.kill()
      finish({ ok: false, error: `PlantUML timed out after ${RENDER_TIMEOUT / 1000}s` })
    }, RENDER_TIMEOUT)

    child.stdout.on('data', (chunk: Buffer) => {
      stdout.push(chunk)
      stdoutLength += chunk.length
      if (stdoutLength > OUTPUT_LIMIT) child.kill()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })

    child.on('error', (err) => {
      finish({ ok: false, error: `Could not run "${detection.java}" — ${err.message}` })
    })

    child.on('close', (exitCode) => {
      const bytes = Buffer.concat(stdout)
      const detail = stderr.trim() ? `: ${stderr.trim().slice(-400)}` : ''

      if (exitCode !== 0) {
        finish({ ok: false, error: `PlantUML exited with code ${exitCode}${detail}` })
        return
      }
      if (bytes.length > OUTPUT_LIMIT) {
        finish({ ok: false, error: 'The diagram exceeded the 16 MB output limit' })
        return
      }
      if (isSvg) {
        const head = bytes.subarray(0, 200).toString('utf8').trimStart()
        if (!head.startsWith('<?xml') && !head.startsWith('<svg')) {
          finish({ ok: false, error: `PlantUML did not produce valid SVG${detail}` })
          return
        }
        finish({ ok: true, mime: 'image/svg+xml', data: bytes.toString('base64') })
        return
      }
      if (!bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
        finish({ ok: false, error: `PlantUML did not produce a PNG${detail}` })
        return
      }
      finish({ ok: true, mime: 'image/png', data: bytes.toString('base64') })
    })

    child.stdin.end(Buffer.from(source, 'utf8'))
  })
}
