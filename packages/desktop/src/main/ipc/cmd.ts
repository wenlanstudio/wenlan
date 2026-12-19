import { ipcMain } from 'electron'
import log from 'electron-log'
import { resolveCommand } from '../utils/resolveCommand'
import { resolvePandocCommand } from '../utils/pandoc'
import { checkCrossrefFull } from '../utils/crossref'
import type { PandocCommandInfo } from '@shared/types/pandoc'
import type { CrossrefCheckInfo } from '@shared/types/crossref'

export const registerCmdHandlers = (): void => {
  ipcMain.handle('mt::cmd::exists', async(_event, name: string) => {
    try {
      return (await resolveCommand(name)) !== null
    } catch {
      return false
    }
  })

  // Report the binary an export would spawn, which `mt::cmd::exists` cannot name (#2751).
  ipcMain.handle('mt::pandoc::command', async(): Promise<PandocCommandInfo> => {
    try {
      return await resolvePandocCommand()
    } catch (error) {
      // The pane draws no status line when this rejects, so a failed lookup answers "no pandoc".
      log.error('Failed to resolve the pandoc command:', error)
      return { command: null }
    }
  })

  // 设置页「重新检测」：override 传当前输入框的值（尚未落盘也要能测），
  // 留空则由 checkCrossrefFull 走偏好/自动探测。
  ipcMain.handle('mt::crossref::check', async(
    _event,
    override?: string
  ): Promise<CrossrefCheckInfo> => {
    try {
      const pandocCommand = (await resolvePandocCommand()).command
      return await checkCrossrefFull(pandocCommand, override || undefined)
    } catch (error) {
      log.error('Failed to check pandoc-crossref:', error)
      return {
        command: null,
        crossrefVersion: null,
        builtWithPandoc: null,
        matched: false,
        pandocVersion: null,
        guide: 'pandoc-crossref check failed'
      }
    }
  })
}
