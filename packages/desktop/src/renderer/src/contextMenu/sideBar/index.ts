import {
  SEPARATOR,
  getNewFile,
  getNewFromTemplate,
  getNewDirectory,
  getCOPY,
  getCUT,
  getPASTE,
  getRENAME,
  getDELETE,
  getCopyPath,
  getShowInFolder,
  getPublishToWenshu
} from './menuItems'
import { popupContextMenu, type ContextMenuItem } from '../popupMenu'
import { useAuthStore } from '@/store/auth'

export const showContextMenu = (
  event: { clientX: number; clientY: number },
  hasPathCache: boolean,
  // 右键命中的文件；侧栏多选时传整个集合。文件夹 / 根右键不传。
  targetPaths: string[] = []
): void => {
  const contextItems: ContextMenuItem[] = [
    getNewFile(),
    getNewFromTemplate(),
    getNewDirectory(),
    SEPARATOR,
    getCOPY(),
    getCUT(),
    getPASTE(),
    SEPARATOR,
    getRENAME(),
    getDELETE(),
    SEPARATOR,
    getCopyPath(),
    getShowInFolder()
  ]

  // 教育版叠加项只在教师侧出现：学生 / 常规用户 / 学校租户无教师角色
  // 都不应看到「发布到文枢」。判据复用 auth.isEducationUser（角色已落盘）。
  if (useAuthStore().isEducationUser) {
    contextItems.push(SEPARATOR, getPublishToWenshu(targetPaths))
  }

  // PASTE entry (index 6) toggles based on the cached source path.
  contextItems[6].enabled = hasPathCache

  const items: ContextMenuItem[] = contextItems.map((item) => {
    if (!item || item.type === 'separator') return item
    const click = item.click
    return {
      ...item,
      click: click ? () => click(null, null) : undefined
    }
  })

  popupContextMenu(items, { x: event.clientX, y: event.clientY })
}
