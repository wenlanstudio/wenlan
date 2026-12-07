import fs from 'fs'
import path from 'path'
import Store, { type Schema } from 'electron-store'
import { BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import log from 'electron-log'
import { withRequiredTreeExcludes } from 'common/filesystem/paths'
import { isWindows } from '../config'
import { hasSameKeys } from '../utils'
import { t } from '../i18n'
import { onInternalChannel } from '../utils/internalIpc'
import { TypedEmitter } from '@shared/types/typedEmitter'
import type { IUserPreferences } from '@shared/types/preferences'
import schema from './schema.json'

const PREFERENCES_FILE_NAME = 'preferences'

// The Preference class extends EventEmitter but does not currently emit any
// events itself — keep the event map empty until concrete events are added.
type PreferenceEvents = Record<string, unknown[]>

// Structural subset of EnvPaths/AppPaths — only `preferencesPath` is read here.
interface AppPaths {
  readonly preferencesPath: string
}

class Preference extends TypedEmitter<PreferenceEvents> {
  public readonly preferencesPath: string
  public readonly hasPreferencesFile: boolean
  public readonly store: Store<IUserPreferences>
  public readonly staticPath: string

  /**
   * devMode OFF 闸门（DI 注入，避免与窗口管理器循环依赖）：返回当前打开的
   * 代码文件路径列表（空 = 无）。null = 守卫未装配（早期启动），放行。
   */
  private _devModeOffGuard: (() => string[]) | null = null

  /**
   * @param paths The path instance.
   *
   * NOTE: This throws an exception when validation fails.
   */
  constructor(paths: AppPaths) {
    // TODO: Preferences should not loaded if global.MARKTEXT_SAFE_MODE is set.
    super()

    const { preferencesPath } = paths
    this.preferencesPath = preferencesPath
    this.hasPreferencesFile = fs.existsSync(
      path.join(this.preferencesPath, `./${PREFERENCES_FILE_NAME}.json`)
    )
    this.store = new Store<IUserPreferences>({
      schema: schema as unknown as Schema<IUserPreferences>,
      name: PREFERENCES_FILE_NAME,
      migrations: {
        '0.18.6': (store) => {
          if (store.get('startUpAction') === 'lastState') {
            store.set('startUpAction', 'openLastFolder')
          }
        },
        // #30（Typora 式一文件一窗口）：schema/renderer 默认均已改为 true，但首启
        // 默认实际取自 static/preference.json，漏改导致存量用户固化 false —— 双击 md
        // 关联打开被塞进已有窗口。迁移把存量 false 纠正为 true；用户之后仍可在设置
        // 里关掉该开关（键存在时不被本迁移覆盖，因为 migration 只跑一次）。
        '1.4.7': (store) => {
          if (store.get('openFilesInNewWindow') === false) {
            store.set('openFilesInNewWindow', true)
          }
        }
      },
      beforeEachMigration: (_store, context) => {
        log.info(`Preferences migration: ${context.fromVersion} -> ${context.toVersion}`)
      }
    })

    this.staticPath = path.join(global.__static, 'preference.json')
    this.init()
  }

  init = (): void => {
    let defaultSettings: Record<string, unknown> | null = null
    try {
      defaultSettings = JSON.parse(fs.readFileSync(this.staticPath, { encoding: 'utf8' }) || '{}')

      // Set best theme on first application start.
      if (nativeTheme.shouldUseDarkColors) {
        defaultSettings!.theme = 'dark'
      }

      // First start: leave `language` unset so it can be detected from the
      // system language once the app is ready. `app.getLocale()` returns an
      // empty string before the ready event, so detecting here would always
      // fall back to English. The key stays in preference.json, so the
      // hasSameKeys cleanup below keeps treating it as a known setting.
      if (!this.hasPreferencesFile) {
        delete defaultSettings!.language
      }
    } catch (err) {
      log.error(err)
    }

    if (!defaultSettings) {
      throw new Error('Can not load static preference.json file')
    }

    // I don't know why `this.store.size` is 3 when first load, so I just check file existed.
    if (!this.hasPreferencesFile) {
      this.store.set(defaultSettings)
    } else {
      // Stored exclude lists predate newly added required patterns (e.g. .wenlan).
      // Top them up additively on every start — unlike a versioned migration,
      // this also reaches users already on the current version. Custom entries
      // and ordering are preserved.
      const storedExcludes = this.store.get('treePathExcludePatterns')
      if (Array.isArray(storedExcludes)) {
        const merged = withRequiredTreeExcludes(storedExcludes)
        if (merged.length !== storedExcludes.length) {
          this.store.set('treePathExcludePatterns', merged)
        }
      }

      // devMode 前身键一次性收编：treeShowAllFiles/codeFileEditableByDefault 只在
      // 未发布的开发构建里存在过，故用每次启动的增量修补（同上 exclude 合并先例）
      // 而非版本门控迁移——dev 机的 projectVersion 不动，版本迁移永不重跑，旧键
      // 会被下方 hasSameKeys 清理先行删掉、值丢失。有任一为 true 则继承为 devMode，
      // 旧键随后被 hasSameKeys 正常移除。幂等：旧键清理后此分支不再命中。
      const legacyShowAll = this.store.get('treeShowAllFiles')
      const legacyEditable = this.store.get('codeFileEditableByDefault')
      if (typeof legacyShowAll !== 'undefined' || typeof legacyEditable !== 'undefined') {
        if (legacyShowAll === true || legacyEditable === true) {
          this.store.set('devMode', true)
        }
        if (typeof legacyShowAll !== 'undefined') this.store.delete('treeShowAllFiles')
        if (typeof legacyEditable !== 'undefined') this.store.delete('codeFileEditableByDefault')
        log.info('Preferences: migrated legacy code-file prefs into devMode')
      }

      // Because `this.getAll()` will return a plainObject, so we can not use `hasOwnProperty` method
      // const plainObject = () => Object.create(null)
      const userSetting = this.getAll() as Record<string, unknown>
      // Update outdated settings
      const requiresUpdate = !hasSameKeys(defaultSettings, userSetting)
      const userSettingKeys = Object.keys(userSetting)
      const defaultSettingKeys = Object.keys(defaultSettings)

      if (requiresUpdate) {
        // TODO(fxha): For performance reasons, we should try to replace 'electron-store' because
        //   it does multiple blocking I/O calls when changing entries. There is no transaction or
        //   async I/O available. The core reason we changed to it was JSON scheme validation.

        // Remove outdated settings
        for (const key of userSettingKeys) {
          if (!defaultSettingKeys.includes(key)) {
            delete userSetting[key]
            this.store.delete(key)
          }
        }

        // Add new setting options
        let addedNewEntries = false
        for (const key in defaultSettings) {
          if (!userSettingKeys.includes(key)) {
            addedNewEntries = true
            userSetting[key] = defaultSettings[key]
          }
        }
        if (addedNewEntries) {
          this.store.set(userSetting)
        }
      }
    }

    this._listenForIpcMain()
  }

  getAll(): IUserPreferences {
    return this.store.store as IUserPreferences
  }

  setItem(key: string, value: unknown): void {
    // 开发模式 false→true 跳变：额外发内部事件，让各编辑窗对已打开的根目录
    // 重扫（OFF 期间启动的树不含非 md 文件，中途开启需一次全新扫描才可见）。
    const devModeTurnedOn = key === 'devMode' && value === true && this.store.get('devMode') !== true
    this.store.set(key, value)
    ipcMain.emit('broadcast-preferences-changed', { [key]: value })
    if (devModeTurnedOn) {
      ipcMain.emit('dev-mode-enabled')
    }
  }

  getItem<T = unknown>(key: string): T {
    return this.store.get(key) as T
  }

  /** 装配 devMode OFF 闸门（app 启动时注入窗口管理器的回调）。 */
  setDevModeOffGuard(guard: (() => string[]) | null): void {
    this._devModeOffGuard = guard
  }

  /**
   * devMode true→false 意图守卫：还有打开的代码文件标签时拒绝关闭（用户手动
   * 关完再关开关），并把 devMode:true 回弹广播出去——设置窗的勾选框绑定自家
   * store 且跟随 `mt::user-preference` 广播，视觉上会当场弹回 ON。
   *
   * @returns 被拦截时返回仍打开的代码文件标签数；放行返回 0（此时 settings
   * 里的 devMode 键已剔除，其余键照常生效）。
   */
  guardDevModeOff(settings: Record<string, unknown>): number {
    if (settings.devMode !== false || this.getItem<boolean>('devMode') !== true) {
      return 0
    }
    const openPaths = this._devModeOffGuard ? this._devModeOffGuard() : []
    if (openPaths.length === 0) {
      return 0
    }
    delete settings.devMode
    ipcMain.emit('broadcast-preferences-changed', { devMode: true })
    log.warn(
      `Preferences: devMode off blocked, ${openPaths.length} code-file tab(s) remain: ${openPaths.join(', ')}`
    )
    return openPaths.length
  }

  /**
   * Change multiple setting entries.
   *
   * @param settings A settings object or subset object with key/value entries.
   * @returns devMode 关闭被闸门拦截时的代码文件标签数（放行为 0）。
   */
  setItems(settings: Record<string, unknown> | null | undefined): number {
    if (!settings) {
      log.error('Cannot change settings without entires: object is undefined or null.')
      return 0
    }

    const devModeBlockedCount = this.guardDevModeOff(settings)

    Object.keys(settings).forEach((key) => {
      this.setItem(key, settings[key])
    })
    return devModeBlockedCount
  }

  getPreferredEol(): 'lf' | 'crlf' {
    const endOfLine = this.getItem<string>('endOfLine')
    if (endOfLine === 'lf') {
      return 'lf'
    }
    return endOfLine === 'crlf' || isWindows ? 'crlf' : 'lf'
  }

  exportJSON(): void {
    // todo
  }

  importJSON(): void {
    // todo
  }

  _listenForIpcMain(): void {
    ipcMain.on('mt::ask-for-user-preference', (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (win) {
        win.webContents.send('mt::user-preference', this.getAll())
      }
    })
    ipcMain.on('mt::set-user-preference', (e, settings: Record<string, unknown>) => {
      const devModeBlockedCount = this.setItems(settings)
      if (devModeBlockedCount > 0) {
        // 弹窗归发起方窗口（设置窗）；内部通道（菜单/AI）同样被拦但静默。
        const win = BrowserWindow.fromWebContents(e.sender)
        if (win) {
          void dialog.showMessageBox(win, {
            type: 'warning',
            buttons: [t('dialog.ok')],
            defaultId: 0,
            title: t('dialog.devModeBlockedTitle'),
            message: t('dialog.devModeBlockedMessage', { count: devModeBlockedCount })
          })
        }
      }
      // Keep the per-window logical zoom in sync so zoomIn/zoomOut compute
      // from the right baseline after the renderer changes zoom via preferences.
      if (typeof settings.zoom === 'number') {
        const win = BrowserWindow.fromWebContents(e.sender)
        if (win) {
          (win as unknown as { __marktextZoom?: number }).__marktextZoom = settings.zoom
        }
      }
    })
    ipcMain.on('mt::cmd-toggle-autosave', () => {
      this.setItem('autoSave', !this.getItem('autoSave'))
    })

    onInternalChannel('set-user-preference', (settings: Record<string, unknown>) => {
      this.setItems(settings)
    })
  }
}

export default Preference
