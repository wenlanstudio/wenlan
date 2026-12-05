/**
 * 工程模型 IPC（project-model.md）：renderer 只读工程信息、初始化/解除课程工程、
 * 读取 registry、打开已登记工程。写盘收口在 main，与菜单共用 main/project 核心。
 */
import path from 'path'
import { app, BrowserWindow, ipcMain } from 'electron'
import log from 'electron-log'
import { WindowType } from '../windows/base'
import {
  deinitCourseProject,
  getProjectInfo,
  initCourseProject,
  listRegisteredProjects,
  resolveRootForAi
} from '../project'
import type {
  InitCourseOptions,
  ProjectActionResult,
  ProjectInfo,
  RegisteredProject
} from '@shared/types/project'

const isTeachingWindow = (e: Electron.IpcMainInvokeEvent): boolean => {
  const win = BrowserWindow.fromWebContents(e.sender)
  return Boolean(win && (win as unknown as { type?: string }).type === WindowType.TEACHING)
}

const homeDir = (): string => app.getPath('home')

const refuse = (root: string): ProjectActionResult => ({
  ok: false,
  root,
  message: 'Not available in teaching window.'
})

export const registerProjectHandlers = (): void => {
  ipcMain.handle('project::get-info', (_e, dir: string): ProjectInfo => getProjectInfo(dir || ''))

  ipcMain.handle('project::list-registered', (): RegisteredProject[] =>
    listRegisteredProjects(homeDir())
  )

  ipcMain.handle(
    'project::init-course',
    (e, dir: string, options?: InitCourseOptions): ProjectActionResult => {
      if (isTeachingWindow(e)) return refuse(path.resolve(dir || ''))
      try {
        const result = initCourseProject(dir || '', homeDir(), options || {})
        if (result.ok) ipcMain.emit('menu-add-recently-used', result.root)
        return result
      } catch (error) {
        log.error('[project] init course failed:', error)
        return {
          ok: false,
          root: path.resolve(dir || ''),
          message: String(error instanceof Error ? error.message : error)
        }
      }
    }
  )

  ipcMain.handle(
    'project::deinit-course',
    (e, dir: string): ProjectActionResult => {
      if (isTeachingWindow(e)) return refuse(resolveRootForAi(dir || ''))
      try {
        const result = deinitCourseProject(dir || '', homeDir())
        if (result.ok) ipcMain.emit('menu-add-recently-used', result.root)
        return result
      } catch (error) {
        log.error('[project] deinit course failed:', error)
        return {
          ok: false,
          root: resolveRootForAi(dir || ''),
          message: String(error instanceof Error ? error.message : error)
        }
      }
    }
  )

  // 教学 Tab 的本地课程工程入口：复用 App 的 openFolder（含最近文档与 watcher）。
  ipcMain.handle('project::open-root', (e, root: string): string => {
    const resolved = path.resolve(root || '')
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return ''
    ipcMain.emit('app-open-directory-by-id', win.id, resolved, true, true)
    return resolved
  })
}
