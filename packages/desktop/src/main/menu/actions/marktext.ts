import { autoUpdater } from 'electron-updater'
import { BrowserWindow, Menu, ipcMain, shell } from 'electron'
import log from 'electron-log'
import { COMMANDS } from '../../commands'
import type { CommandManager } from '../../commands'
import { isOsx } from '../../config'
import {
  cancelActiveDownload,
  checkForUpdatesAcrossFeeds,
  clearReadyState,
  downloadUpdateAcrossFeeds,
  isDownloadChainRunning,
  isFeedChainRunning,
  isStaleUpdaterEvent,
  readReadyState,
  writeReadyState
} from '../../updateFeeds'
import type { FeedChainResult } from '../../updateFeeds'
import { probeDownloadSpeed } from '../../updateNetwork'

export const RELEASES_URL = 'https://github.com/wenlanstudio/wenlan/releases'

let runningUpdate = false
let win: BrowserWindow | null = null
/** 启动自检期间「无更新 / 出错」不打扰用户，但发现新版本仍照常自动下载。 */
let silentCheck = false
/** 渲染层上报的省流意图（navigator.connection.saveData）。 */
let saveDataEnabled = false
let activeVersion: string | null = null
let lastProgressAt = 0
let lastProgressPercent = 0

autoUpdater.autoDownload = false
// 必须显式关闭：默认 true 会在用户正常退出应用时把已下载但未确认安装的
// 更新偷偷装掉，「稍后安装」的就绪卡片就形同虚设。
autoUpdater.autoInstallOnAppQuit = false

/** 广播到所有窗口（D10 两个 BrowserWindow 共用同一 bundle）。 */
const broadcast = (channel: string, payload: unknown): void => {
  const windows = BrowserWindow.getAllWindows()
  if (windows.length === 0) {
    win?.webContents.send(channel, payload)
    return
  }
  for (const window of windows) {
    window.webContents.send(channel, payload)
  }
}

autoUpdater.on('error', (error: Error) => {
  const err = error as Error | null
  const message = err === null ? 'Error: unknown' : (err.message || err).toString()
  // 换源链进行中的中间源失败只记日志——最终失败由调用方统一上报，
  // 否则用户会看到 OSS 失败的假警报（后续源可能成功）。超时后被放弃的
  // 请求也可能迟到报错，同样不能弹给用户。
  if (
    silentCheck ||
    isFeedChainRunning() ||
    isDownloadChainRunning() ||
    isStaleUpdaterEvent()
  ) {
    log.warn('[update] update check failed:', message)
  } else {
    broadcast('mt::UPDATE_ERROR', message)
  }
})

/**
 * 自动下载（2026-12-03）。发现新版本不再弹确认框，直接后台下载；
 * 下载完成后由 update-downloaded / 链结果推送「已就绪」，让用户决定何时安装。
 */
const startAutoDownload = (): void => {
  if (runningUpdate || isDownloadChainRunning()) return
  if (saveDataEnabled) {
    broadcast('mt::UPDATE_PHASE', { phase: 'save-data', version: activeVersion })
    return
  }
  runningUpdate = true
  lastProgressAt = 0
  lastProgressPercent = 0
  broadcast('mt::UPDATE_PHASE', { phase: 'checking', version: activeVersion })
  void downloadUpdateAcrossFeeds({
    onPhase: (phase) => {
      if (phase.phase === 'downloading') activeVersion = phase.version
      broadcast('mt::UPDATE_PHASE', phase)
    },
    probe: probeDownloadSpeed,
    minSpeedKbps: 150
  }).then((result) => {
    if (result.ok) {
      const version = activeVersion ?? 'unknown'
      writeReadyState({ version, source: result.source, downloadedAt: Date.now() })
      // 不再 quitAndInstall：由渲染层的就绪卡片 / 徽标等待用户点「开始更新」。
      broadcast('mt::UPDATE_READY', { version })
      return
    }
    if (result.cancelled) return
    if (result.slowNetwork) {
      broadcast('mt::UPDATE_PHASE', {
        phase: 'slow-network',
        version: activeVersion,
        reason: result.error.message
      })
      return
    }
    broadcast('mt::UPDATE_ERROR', `Error: ${result.error.message}`)
  }).finally(() => {
    // 无论结果分支、广播是否抛错，都必须解锁；旧版靠每个分支手写复位，
    // 一旦某个分支抛异常，之后再点「检查更新」就会被静默忽略。
    runningUpdate = false
  })
}

/**
 * 统一的检查入口：锁只在这里复位，且用 finally 保证任何异常都不留死锁。
 * 检查链自身对每个源也有超时，不会再出现「一个源挂起 → 整个入口失灵」。
 */
const runCheck = async(): Promise<FeedChainResult> => {
  try {
    return await checkForUpdatesAcrossFeeds()
  } finally {
    runningUpdate = false
    silentCheck = false
  }
}

/** 检查结果统一广播一次；链期间 autoUpdater 的事件全部静默，避免重复/误报。 */
const applyCheckResult = (result: FeedChainResult, silent: boolean): void => {
  if (!result.ok) {
    if (silent) {
      log.warn('[update] silent update check failed:', result.error.message)
    } else {
      broadcast('mt::UPDATE_ERROR', `Error: ${result.error.message}`)
    }
    return
  }
  if (!result.updateAvailable) {
    if (!silent) broadcast('mt::UPDATE_NOT_AVAILABLE', '当前已是最新版本。')
    return
  }
  activeVersion = result.version ?? activeVersion
  broadcast('mt::UPDATE_PHASE', { phase: 'available', version: activeVersion })
  startAutoDownload()
}

autoUpdater.on('update-available', (info) => {
  // 检查链逐源 emit、下载链换源重 check 也 emit：链期间一律只记日志。
  // 版本与阶段由 applyCheckResult / 下载阶段回调统一广播一次，避免被
  // 末位的陈旧缓存源覆盖。绝不能在这里起下载链（会与检查链并发）。
  if (isFeedChainRunning() || isDownloadChainRunning() || isStaleUpdaterEvent()) {
    log.info(`[update] (chain) update-available: ${info.version}`)
    return
  }
  activeVersion = info.version
  broadcast('mt::UPDATE_PHASE', { phase: 'available', version: info.version })
})

autoUpdater.on('update-not-available', () => {
  // 「这个源没有更新」不等于「没有任何源有更新」：链期间必须静默，
  // 由 applyCheckResult 在整条链跑完后统一判定。
  if (isFeedChainRunning() || isDownloadChainRunning() || isStaleUpdaterEvent()) {
    log.info('[update] (chain) update-not-available')
    return
  }
  broadcast('mt::UPDATE_NOT_AVAILABLE', '当前已是最新版本。')
})

autoUpdater.on('download-progress', (info) => {
  // 一次 200MB 下载会刷几百条事件，按 500ms / 5% 合并，避免 IPC 风暴。
  const now = Date.now()
  if (now - lastProgressAt < 500 && info.percent - lastProgressPercent < 5) return
  lastProgressAt = now
  lastProgressPercent = info.percent
  broadcast('mt::UPDATE_PROGRESS', {
    percent: info.percent,
    transferred: info.transferred,
    total: info.total,
    bytesPerSecond: info.bytesPerSecond
  })
})

autoUpdater.on('update-cancelled', () => {
  log.info('[update] download cancelled by user')
  runningUpdate = false
  broadcast('mt::UPDATE_CANCELLED', { version: activeVersion })
})

autoUpdater.on('update-downloaded', (info) => {
  // 安装动作已挪到 mt::INSTALL_UPDATE；这里只记日志，绝不强退。
  log.info(`[update] ${info.version} downloaded, waiting for user confirmation`)
})

// --- Renderer actions ------------------------------------------------------

ipcMain.on('mt::CANCEL_UPDATE', () => {
  // 没有在途下载时也要把卡片切到「已取消」，避免按钮点了没反应。
  if (!cancelActiveDownload()) {
    broadcast('mt::UPDATE_CANCELLED', { version: activeVersion })
  }
})

ipcMain.on('mt::INSTALL_UPDATE', () => {
  if (isOsx) {
    // ad-hoc 签名走不了 Squirrel.Mac，引导到发布页由用户手动安装。
    void shell.openExternal(RELEASES_URL)
    return
  }
  clearReadyState()
  autoUpdater.quitAndInstall()
})

ipcMain.on('mt::RETRY_UPDATE', () => {
  if (runningUpdate || isDownloadChainRunning()) return
  runningUpdate = true
  broadcast('mt::UPDATE_PHASE', { phase: 'checking', version: activeVersion })
  void runCheck()
    .then((result) => applyCheckResult(result, false))
    .catch((err) => {
      runningUpdate = false
      broadcast('mt::UPDATE_ERROR', `Error: ${err instanceof Error ? err.message : String(err)}`)
    })
})

ipcMain.on('mt::UPDATE_SAVE_DATA', (_event, enabled: boolean) => {
  saveDataEnabled = enabled === true
})

// 窗口启动后主动拉取状态：否则「已下载待安装」在重启后徽标会消失，
// 而安装包其实还躺在 update cache 里。
ipcMain.on('mt::UPDATE_STATE_REQUEST', () => {
  const ready = readReadyState()
  if (ready) {
    activeVersion = ready.version
    broadcast('mt::UPDATE_READY', { version: ready.version, restored: true })
  }
})

ipcMain.on('mt::check-for-update', (event) => {
  const senderWin = BrowserWindow.fromWebContents(event.sender)
  checkUpdates(senderWin)
})

// --------------------------------------------------------

export const userSetting = (): void => {
  ipcMain.emit('app-create-settings-window')
}

export const checkUpdates = (browserWindow: BrowserWindow | null): void => {
  if (runningUpdate || isDownloadChainRunning()) return
  runningUpdate = true
  win = browserWindow
  broadcast('mt::UPDATE_PHASE', { phase: 'checking', version: activeVersion })
  void runCheck()
    .then((result) => applyCheckResult(result, false))
    .catch((err) => {
      runningUpdate = false
      broadcast('mt::UPDATE_ERROR', `Error: ${err instanceof Error ? err.message : String(err)}`)
    })
}

/** 返回检查是否成功，供启动自检决定要不要消耗 24h 配额。 */
export const checkUpdatesSilently = async(
  browserWindow: BrowserWindow | null
): Promise<boolean> => {
  if (runningUpdate || isDownloadChainRunning()) return true
  runningUpdate = true
  silentCheck = true
  win = browserWindow
  try {
    // runCheck 的 finally 已解锁，这时起下载链才不会和 checkForUpdates 并发。
    const result = await runCheck()
    applyCheckResult(result, true)
    return result.ok
  } catch (err) {
    log.warn('[update] silent update check failed:', err)
    return false
  }
}

export const osxHide = (): void => {
  if (isOsx) {
    Menu.sendActionToFirstResponder('hide:')
  }
}

export const osxHideAll = (): void => {
  if (isOsx) {
    Menu.sendActionToFirstResponder('hideOtherApplications:')
  }
}

export const osxShowAll = (): void => {
  if (isOsx) {
    Menu.sendActionToFirstResponder('unhideAllApplications:')
  }
}

// --- Commands -------------------------------------------------------------

export const loadMarktextCommands = (commandManager: CommandManager): void => {
  commandManager.add(COMMANDS.MT_HIDE, osxHide)
  commandManager.add(COMMANDS.MT_HIDE_OTHERS, osxHideAll)
}
