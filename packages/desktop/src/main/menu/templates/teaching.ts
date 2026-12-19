import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { t } from '../../i18n'
import { isEducationUser } from '../../auth'
import {
  chooseProjectsRootForWindow,
  openProjectsRootForWindow
} from '../../teaching/projectsRoot'

/**
 * 教育版「教学」菜单（D10 叠加态）。
 *
 * 不新增 IPC 通道：直接复用 renderer 命令中心已监听的
 * `mt::execute-command-by-id`，触发静态命令 `teaching.publish` / `teaching.restoreDoc`。
 * 未登录 / 非教师账号表面零教学概念：只在教师侧可见（学生、常规用户、
 * 学校租户无教师角色一律隐藏）。登录态或角色变化时 AppMenu 重建编辑器菜单，
 * 这里按构建时的身份取值。
 */
export default function(): MenuItemConstructorOptions {
  return {
    id: 'teachingMenu',
    label: t('teaching.menu'),
    visible: isEducationUser(),
    submenu: [
      {
        label: t('teaching.publish'),
        click(_menuItem, browserWindow) {
          const win = browserWindow as BrowserWindow | undefined
          win?.webContents.send('mt::execute-command-by-id', 'teaching.publish')
        }
      },
      {
        // 把当前打开的讲义副本还原为服务端最新发布内容——本地是笔记面，
        // 服务端是内容权威，还原 = 强制重拉覆盖。
        label: t('teaching.restoreDocMenu'),
        click(_menuItem, browserWindow) {
          const win = browserWindow as BrowserWindow | undefined
          win?.webContents.send('mt::execute-command-by-id', 'teaching.restoreDoc')
        }
      },
      { type: 'separator' },
      {
        // 文件 tab 默认落在课程工作区；用户切去别的文件夹后可从这里切回。
        label: t('teaching.workspaceOpen'),
        click(_menuItem, browserWindow) {
          const win = browserWindow as BrowserWindow | undefined
          if (win) openProjectsRootForWindow(win)
        }
      },
      {
        label: t('teaching.workspaceChoose'),
        click(_menuItem, browserWindow) {
          const win = browserWindow as BrowserWindow | undefined
          if (win) void chooseProjectsRootForWindow(win)
        }
      }
    ]
  }
}
