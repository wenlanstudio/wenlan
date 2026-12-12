import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The module reads the app root to find a bundled jar; vitest has no Electron.
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() }
}))

const {
  detectPlantuml,
  plantumlConfig,
  renderPlantumlLocally,
  resolvePlantumlJar,
  setPlantumlSource,
  wrapPlantumlSource
} = await import('main_renderer/ipc/plantuml')

const emptyConfig = { jarPath: '', javaPath: '', jdkHome: '' }

afterEach(() => {
  delete process.env.PLANTUML_JAR
})

describe('wrapPlantumlSource', () => {
  it('adds the @startuml pair an author left out', () => {
    expect(wrapPlantumlSource('A -> B')).toBe('@startuml\nA -> B\n@enduml')
  })

  it('leaves a complete diagram alone', () => {
    const source = '@startuml\nA -> B\n@enduml'
    expect(wrapPlantumlSource(source)).toBe(source)
  })

  it('refuses an empty block instead of asking PlantUML to draw nothing', () => {
    expect(() => wrapPlantumlSource('   ')).toThrow(/empty/)
  })
})

describe('resolvePlantumlJar', () => {
  it('does not substitute a different jar for a configured path that is unusable', () => {
    expect(resolvePlantumlJar('D:/definitely/missing/plantuml.jar')).toBeNull()
  })

  it('uses a configured jar that exists', () => {
    const jar = join(mkdtempSync(join(tmpdir(), 'wenlan-plantuml-')), 'plantuml.jar')
    writeFileSync(jar, '')
    expect(resolvePlantumlJar(jar)).toBe(jar)
  })

  it('falls back to PLANTUML_JAR when nothing is configured', () => {
    const jar = join(mkdtempSync(join(tmpdir(), 'wenlan-plantuml-')), 'plantuml.jar')
    writeFileSync(jar, '')
    process.env.PLANTUML_JAR = jar
    expect(resolvePlantumlJar('')).toBe(jar)
  })
})

describe('plantumlConfig', () => {
  it('reads the preference lazily, so changing it needs no restart', () => {
    let jarPath = 'first'
    setPlantumlSource(() => ({ jarPath, javaPath: '', jdkHome: '' }))
    expect(plantumlConfig().jarPath).toBe('first')
    jarPath = 'second'
    expect(plantumlConfig().jarPath).toBe('second')
    setPlantumlSource(() => emptyConfig)
  })
})

describe('detectPlantuml', () => {
  it('names the configured jar when it does not exist', async() => {
    const detection = await detectPlantuml({
      ...emptyConfig,
      jarPath: 'D:/definitely/missing/plantuml.jar'
    })

    expect(detection.ok).toBe(false)
    expect(detection.error).toMatch(/jar does not exist/)
  })
})

// CI has neither the jar nor a Java 11+; these run on a workstation that has both.
const local = await detectPlantuml(emptyConfig)
const describeLocal = local.ok ? describe : describe.skip

describeLocal('local PlantUML jar', () => {
  it('renders a diagram into a PNG', async() => {
    const result = await renderPlantumlLocally('@startuml\nA -> B: 你好\n@enduml', {
      format: 'png',
      config: emptyConfig
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.mime).toBe('image/png')
      const bytes = Buffer.from(result.data, 'base64')
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(bytes.length).toBeGreaterThan(500)
    }
  })

  it('renders the same diagram as SVG for the preview', async() => {
    const result = await renderPlantumlLocally('A -> B', { format: 'svg', config: emptyConfig })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.mime).toBe('image/svg+xml')
      expect(Buffer.from(result.data, 'base64').toString('utf8')).toContain('<svg')
    }
  })

  it('feeds the source through stdin, so shell metacharacters stay inert', async() => {
    const result = await renderPlantumlLocally(
      '@startuml\nA -> B : "$(whoami) & calc.exe"\n@enduml',
      { format: 'png', config: emptyConfig }
    )

    expect(result.ok).toBe(true)
  })
})
