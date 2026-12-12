import { ipcMain, net } from 'electron'
import log from 'electron-log'
import type { DiagramDetection, PlantumlFetchResult } from '@shared/types/ipc'
import { buildPlantumlUrl, type PlantumlFormat } from './plantumlUrl'
import { fetchPlantumlImage } from './plantumlFetch'
import { detectPlantuml } from './plantuml'
import { graphvizDotPath, resolveDotBinary } from './graphviz'

// These handlers are registered before preferences exist, so the server the
// fetch is allowed to reach is wired in once they do.
let configuredServer: (() => string) | null = null

export const setPlantumlServerSource = (source: () => string): void => {
  configuredServer = source
}

export const registerDiagramHandlers = (): void => {
  // 设置页「图片 → 图表渲染」的探测结果：回填当前会用的 dot / jar / Java 路径。
  ipcMain.handle('mt::diagram::detect', async(): Promise<DiagramDetection> => ({
    graphviz: { dot: (await resolveDotBinary(graphvizDotPath())) ?? '' },
    plantuml: await detectPlantuml()
  }))

  ipcMain.handle(
    'mt::diagram::fetch-plantuml',
    async(
      _e,
      server: string,
      encoded: string,
      format: PlantumlFormat
    ): Promise<PlantumlFetchResult> => {
      if (!configuredServer) return { ok: false, error: 'Invalid PlantUML request' }

      const url = buildPlantumlUrl(server, encoded, format, configuredServer())
      if (!url) return { ok: false, error: 'Invalid PlantUML request' }

      try {
        return await fetchPlantumlImage(url, net.fetch)
      } catch (err) {
        log.error('plantuml fetch failed:', err)
        return { ok: false, error: String(err instanceof Error ? err.message : err) }
      }
    }
  )
}
