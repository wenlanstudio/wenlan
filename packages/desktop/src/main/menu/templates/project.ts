import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { t } from '../../i18n'
import { isEducationUser } from '../../auth'
import { readProjectManifest, resolveRootForAi } from '../../project'

/**
 * 「工程」菜单（project-model.md §9）：只在登录教育账号后出现。
 * 学生是普通用户，创建侧 AI 一视同仁；课程工程属于教学下发链，按文枢登录态裁剪。
 * 菜单不直接写盘，统一转发 renderer 命令（与 teaching 菜单同一模式）。
 */
export default function(preferences: {
  getItem<T = unknown>(key: string): T
}): MenuItemConstructorOptions {
  const lastOpenedFolder = preferences.getItem<string>('lastOpenedFolder') || ''
  const manifest = lastOpenedFolder ? readProjectManifest(resolveRootForAi(lastOpenedFolder)) : null
  const isCourse = manifest?.kind === 'course'
  const send = (id: string) => (_menuItem: unknown, browserWindow: unknown): void => {
    ;(browserWindow as BrowserWindow | undefined)?.webContents.send('mt::execute-command-by-id', id)
  }

  return {
    id: 'projectMenu',
    label: t('menu.project.title'),
    visible: isEducationUser(),
    submenu: [
      {
        label: t('menu.project.initCourse'),
        click: send('project.initCourse')
      },
      {
        label: t('menu.project.deinitCourse'),
        visible: isCourse,
        click: send('project.deinitCourse')
      },
      { type: 'separator' },
      {
        label: t('menu.project.updateSpec'),
        click: send('ai.generateSpec')
      }
    ]
  }
}
