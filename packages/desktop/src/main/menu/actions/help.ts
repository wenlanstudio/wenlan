import { type BrowserWindow } from 'electron'
import { openHelpDocs } from '../../windows/help'

export const showAboutDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::about-dialog')
  }
}

/** 帮助菜单 → 在文览里打开 samples 学习路径文档。 */
export const showHelpDocs = (win: BrowserWindow | null | undefined): void => {
  openHelpDocs(win)
}
