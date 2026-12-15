import { ipcMain } from 'electron'

export const selectTheme = (theme: string): void => {
  ipcMain.emit('set-user-preference', { theme })
}

export const setFollowSystemTheme = (followSystemTheme: boolean): void => {
  ipcMain.emit('set-user-preference', { followSystemTheme })
}

/**
 * 用户手动点选主题：同时退出「跟随系统」，否则系统主题变化会立刻覆盖本次选择。
 * 与 selectTheme 分开，避免影响系统主题变化时的自动跟随切换。
 */
export const selectThemeManually = (theme: string): void => {
  ipcMain.emit('set-user-preference', { theme, followSystemTheme: false })
}
