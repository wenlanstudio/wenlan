import { DEFAULT_PLANTUML_SERVER } from '@shared/types/preferences'
import type { ExternalDiagramResult, PlantumlFetchResult } from '@shared/types/ipc'

/**
 * The single decision point for "how does a PlantUML fence become a picture".
 *
 * Local first: the main process runs the PlantUML jar (`java -jar … -pipe`), so
 * a machine with the jar and a Java 11+ runtime draws offline and never hands
 * the diagram source to a third party. When that is unavailable — no jar, no
 * usable Java, or the render failed — callers fall back to the public
 * `www.plantuml.com` service, exactly the way Graphviz falls back to WASM.
 *
 * Output format is per call: the editor preview asks for SVG (vector, scales
 * without pixelation) while the deck and the export chain ask for PNG (IR and
 * python-pptx need a raster image). Results are cached per (source, format);
 * failures are not, so installing a JDK or fixing a path takes effect on the
 * next render without a restart.
 */

export type PlantumlEngine = 'local' | 'remote'

export type PlantumlResult =
  | { ok: true; mime: string; dataUrl: string; engine: PlantumlEngine }
  | { ok: false; error: string }

const MAX_CACHE = 64
const localCache = new Map<string, Promise<PlantumlResult>>()
const remoteCache = new Map<string, Promise<PlantumlResult>>()
let lastWarnedError = ''

/** FNV-1a: rendered results are keyed by source, not by block identity. */
const hashSource = (code: string): string => {
  let hash = 2166136261
  for (let i = 0; i < code.length; i++) {
    hash ^= code.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

/** Tiny promise-sharing LRU: identical keys collapse into one in-flight call. */
const cacheRun = (
  map: Map<string, Promise<PlantumlResult>>,
  key: string,
  task: () => Promise<PlantumlResult>
): Promise<PlantumlResult> => {
  const pending = map.get(key)
  if (pending) return pending

  const request = task().then((result) => {
    // Failures are deliberately not cached: fixing the jar / Java path or
    // reaching the network again must take effect on the next render.
    if (!result.ok) map.delete(key)
    return result
  })
  map.set(key, request)
  if (map.size > MAX_CACHE) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  return request
}

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const invokeLocal = async(code: string, format: 'svg' | 'png'): Promise<PlantumlResult> => {
  try {
    // The browser build has no main process: its bridge answers `undefined`,
    // which is a failed render rather than a thrown TypeError.
    const result = (await window.diagram.renderExternal('plantuml', code, {
      format
    })) as ExternalDiagramResult | undefined
    if (!result?.ok) {
      return { ok: false, error: result?.error ?? '本机 PlantUML 渲染不可用' }
    }
    return {
      ok: true,
      mime: result.mime,
      dataUrl: `data:${result.mime};base64,${result.data}`,
      engine: 'local'
    }
  } catch (error) {
    return { ok: false, error: describe(error) }
  }
}

const invokeRemote = async(code: string, format: 'svg' | 'png'): Promise<PlantumlResult> => {
  try {
    const { encode } = await import('plantuml-encoder')
    const result = (await window.diagram.fetchPlantuml(
      DEFAULT_PLANTUML_SERVER,
      encode(code),
      format
    )) as PlantumlFetchResult | undefined
    if (!result?.ok) {
      return {
        ok: false,
        error: result?.error ?? '公有 PlantUML 服务不可用（浏览器版无法代发请求）'
      }
    }

    // Uint8Array → base64 in slices: `String.fromCharCode(...bytes)` would blow
    // the call stack on a multi-megabyte diagram.
    let binary = ''
    for (let i = 0; i < result.data.length; i += 0x8000) {
      binary += String.fromCharCode(...result.data.subarray(i, i + 0x8000))
    }
    return {
      ok: true,
      mime: result.mime,
      dataUrl: `data:${result.mime};base64,${btoa(binary)}`,
      engine: 'remote'
    }
  } catch (error) {
    return { ok: false, error: describe(error) }
  }
}

/**
 * Local jar only. The preview uses this directly and throws on failure so muya
 * can mark the diagram as drawn by the public server instead.
 */
export const renderPlantumlLocally = (
  code: string,
  format: 'svg' | 'png' = 'png'
): Promise<PlantumlResult> =>
  cacheRun(localCache, `${format}\u0000${hashSource(code)}`, async() => {
    const result = await invokeLocal(code, format)
    if (!result.ok) {
      // Light-touch notice: no error card, no dialog — the public server draws
      // the diagram. The reason is here for anyone who opens devtools.
      if (lastWarnedError !== result.error) {
        lastWarnedError = result.error
        console.warn('[plantuml] local rendering unavailable, using the public server:', result.error)
      }
    }
    return result
  })

/** Public render server only (the fallback path). */
export const renderPlantumlRemotely = (
  code: string,
  format: 'svg' | 'png' = 'png'
): Promise<PlantumlResult> =>
  cacheRun(remoteCache, `${format}\u0000${hashSource(code)}`, () => invokeRemote(code, format))

/** Local first, public server second — what every export / deck path wants. */
export const renderPlantuml = async(
  code: string,
  format: 'svg' | 'png' = 'png'
): Promise<PlantumlResult> => {
  const local = await renderPlantumlLocally(code, format)
  if (local.ok) return local
  return renderPlantumlRemotely(code, format)
}

/** Test helper / preference change: forget cached renders. */
export const clearPlantumlCache = (): void => {
  localCache.clear()
  remoteCache.clear()
  lastWarnedError = ''
}
