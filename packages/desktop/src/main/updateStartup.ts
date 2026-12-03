import path from 'path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import Store from 'electron-store'
import log from 'electron-log'
import { isFile } from 'common/filesystem'
import { checkUpdatesSilently, RELEASES_URL } from './menu/actions/marktext'

const UPDATE_STORE_NAME = 'update-check'
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const STARTUP_DELAY_MS = 30_000
const GITHUB_LATEST_API = 'https://api.github.com/repos/wenlanstudio/wenlan/releases/latest'

interface UpdateCheckStore {
  lastStartupCheckAt: number
}

// electron-updater needs the `app-update.yml` manifest that electron-builder
// writes into the installer's resources (requires the `publish` config in
// electron-builder.yml). Without it, checkForUpdates() just throws.
// macOS 打包版同样带这个文件，只是签名问题影响「安装」而非「检查/下载」，
// 所以不再按平台排除 darwin。
const isRuntimeUpdatable = (): boolean =>
  isFile(path.join(process.resourcesPath, 'app-update.yml'))

const isNewerVersion = (remote: string, current: string): boolean => {
  const parse = (v: string) =>
    v
      .replace(/^v/, '')
      .split(/[.\-+]/)
      .map((part) => Number.parseInt(part, 10) || 0)
  const a = parse(remote)
  const b = parse(current)
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) {
      return (a[i] ?? 0) > (b[i] ?? 0)
    }
  }
  return false
}

/**
 * macOS 兜底路径（2026-12-03）：ad-hoc 签名的包走不了 Squirrel.Mac，
 * 且不带 app-update.yml 时 autoUpdater 会直接抛错。此时退回 GitHub API
 * 手比版本 + 系统弹窗引导到发布页，保证 mac 上更新入口不会消失。
 */
const checkForUpdateOnMac = async(): Promise<void> => {
  try {
    const response = await fetch(GITHUB_LATEST_API, {
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (!response.ok) {
      log.warn(`[update] GitHub API returned ${response.status}`)
      return
    }
    const data = (await response.json()) as { tag_name?: string }
    const latest = data.tag_name
    if (!latest || !isNewerVersion(latest, app.getVersion())) {
      return
    }
    const win = BrowserWindow.getAllWindows()[0] ?? null
    if (!win) {
      return
    }
    const { response: button } = await dialog.showMessageBox(win, {
      type: 'info',
      message: 'A new version is available',
      detail: `Wenlan ${latest.replace(/^v/, '')} is available for download.`,
      buttons: ['Open Releases Page', 'Later'],
      defaultId: 0,
      cancelId: 1
    })
    if (button === 0) {
      await shell.openExternal(RELEASES_URL)
    }
  } catch (err: unknown) {
    log.warn('[update] macOS update check failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * 每天启动 30 秒后检查一次。检查成功才消耗 24h 配额——全源失败时
 * 不写时间戳，避免「清单领先安装包 / 临时断网」导致一整天不再重试。
 */
export const scheduleStartupUpdateCheck = (): void => {
  if (!app.isPackaged) {
    return
  }

  const store = new Store<UpdateCheckStore>({ name: UPDATE_STORE_NAME })
  const last = store.get('lastStartupCheckAt', 0)
  if (Date.now() - last < CHECK_INTERVAL_MS) {
    return
  }

  setTimeout(() => {
    const win = BrowserWindow.getAllWindows()[0] ?? null
    if (!isRuntimeUpdatable()) {
      if (process.platform === 'darwin') {
        store.set('lastStartupCheckAt', Date.now())
        void checkForUpdateOnMac()
      } else {
        log.info('[update] runtime is not updatable; skipping startup update check')
      }
      return
    }
    void checkUpdatesSilently(win).then((ok) => {
      if (ok) {
        store.set('lastStartupCheckAt', Date.now())
      } else if (process.platform === 'darwin') {
        store.set('lastStartupCheckAt', Date.now())
        void checkForUpdateOnMac()
      } else {
        log.info('[update] check failed; 24h quota not consumed')
      }
    })
  }, STARTUP_DELAY_MS)
}
