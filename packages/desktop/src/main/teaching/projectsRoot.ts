import fs from 'fs'
import os from 'os'
import path from 'path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import log from 'electron-log'
import { t } from '../i18n'
import { isDriveRoot } from 'common/filesystem/paths'
import {
  anonymousWorkspaceIdentity,
  claimLegacyRootFor,
  configuredRootFor,
  defaultProjectsRootFor,
  setConfiguredRootFor,
  type WorkspaceIdentity
} from './profileRoots'

/**
 * 课程工作区（edu-client E3.0）的本地根目录。
 *
 * P3 起根按文枢身份隔离：偏好 `projectsRootsByProfile` 是唯一真源，
 * key 与 AuthProfile 一致（`${tenantId}:${userId}`）。常规用户默认落在个人
 * 文档目录，教育用户默认落在主目录的 WenLanProjects；切换身份后教学文件树
 * 跟着换根。安装器交接文件只作为「教育身份首次默认根」采用一次。
 *
 * P3 前的全局根 `projectsRoot` 作为迁移来源保留：教育身份首次解析根时认领它，
 * 写回自己的 per-profile 键后清空旧键。这样升级不丢用户安装时选过的目录，
 * 常规身份也不会被历史课程目录污染。
 */
const ANCHOR_DIR = '.wenlan'
const ANCHOR_FILE = 'workspace.json'
const INSTALLER_HANDOFF = 'installer-projects.txt'

interface PreferencesAccessor {
  getItem<T = unknown>(key: string): T
  setItem(key: string, value: unknown): void
}

type IdentityProvider = () => WorkspaceIdentity | null

let preferences: PreferencesAccessor | null = null
let identityProvider: IdentityProvider = () => null
/** 安装器交接值先留在内存，等教育身份第一次解析根时才采用。 */
let installerRoot = ''

const requirePreferences = (): PreferencesAccessor => {
  if (!preferences) {
    throw new Error('teaching projects root is not initialized')
  }
  return preferences
}

const currentIdentity = (): WorkspaceIdentity => identityProvider() ?? anonymousWorkspaceIdentity()

const getItem = <T = unknown>(key: string): T => requirePreferences().getItem<T>(key)
const setItem = (key: string, value: unknown): void => requirePreferences().setItem(key, value)

const documentsDir = (): string => {
  try {
    return app.getPath('documents')
  } catch {
    return path.join(os.homedir(), 'Documents')
  }
}

/** 兼容旧导出名：匿名身份按教育口径回退到主目录。 */
export const defaultProjectsRoot = (): string => defaultProjectsRootFor(anonymousWorkspaceIdentity())

/**
 * 解析根：配置优先。教育身份首次解析时认领 P3 前的全局历史根（写回 per-profile
 * 并清空旧键）；仍未配置才用安装器交接值；最后按身份取默认。
 * 迁移只发生一次且只针对教育身份，常规用户的个人文档根不受历史配置污染。
 */
const resolveRootForIdentity = (identity: WorkspaceIdentity): string => {
  claimLegacyRootFor(getItem, setItem, identity, root => !isDriveRoot(root))
  const configured = configuredRootFor(getItem, identity)
  if (configured) return configured
  if (identity.kind === 'education' && installerRoot) return installerRoot
  return defaultProjectsRootFor(identity, documentsDir())
}

/** 把实际采用的根写回该身份，并消费掉一次性安装器交接值。 */
const persistChosenRoot = (identity: WorkspaceIdentity, root: string): void => {
  setConfiguredRootFor(getItem, setItem, identity, root)
  if (installerRoot && root === installerRoot) installerRoot = ''
}

/** 解析当前根：空值/盘根落身份默认并回写偏好；顺手补齐目录与根锚点。 */
export const ensureProjectsRoot = (): string => {
  const identity = currentIdentity()
  let root = resolveRootForIdentity(identity)
  if (!root || isDriveRoot(root)) {
    if (root) {
      log.warn(`[teaching] ignoring invalid projectsRoot volume root: ${root}`)
    }
    root = defaultProjectsRootFor(identity, documentsDir())
    setConfiguredRootFor(getItem, setItem, identity, root)
  } else {
    persistChosenRoot(identity, root)
  }
  fs.mkdirSync(root, { recursive: true })

  const anchorDir = path.join(root, ANCHOR_DIR)
  const anchor = path.join(anchorDir, ANCHOR_FILE)
  if (!fs.existsSync(anchor)) {
    fs.mkdirSync(anchorDir, { recursive: true })
    fs.writeFileSync(
      anchor,
      `${JSON.stringify({ schemaVersion: 1, kind: 'course-workspace' }, null, 2)}\n`,
      'utf8'
    )
  }
  return root
}

const openInWindow = (win: BrowserWindow, root: string, activateTab: boolean): void => {
  ipcMain.emit('app-open-directory-by-id', win.id, root, true, activateTab)
}

/** 安装器交接文件只在教育身份首次解析根时采用一次；重复安装不会覆盖用户改过的位置。 */
export const applyInstallerProjectsRoot = (userDataPath: string): void => {
  const handoff = path.join(userDataPath, INSTALLER_HANDOFF)
  if (!fs.existsSync(handoff)) return

  try {
    const picked = fs.readFileSync(handoff, 'utf16le').replace(/^\uFEFF/, '').trim()
    if (picked && isDriveRoot(picked)) {
      log.warn(`[teaching] installer proposed a volume root, ignoring: ${picked}`)
    } else if (picked) {
      installerRoot = picked
      log.info(`[teaching] projectsRoot seeded from installer for education identity: ${picked}`)
    }
  } catch (error) {
    log.warn('[teaching] failed to read installer projects handoff', error)
  } finally {
    fs.rmSync(handoff, { force: true })
  }
}

const reportFailure = (error: unknown): void => {
  const message = error instanceof Error ? error.message : String(error)
  log.error('[teaching] course workspace unavailable:', error)
  dialog.showErrorBox(t('teaching.workspaceError'), message)
}

export const openProjectsRootForWindow = (win: BrowserWindow, activateTab = true): string => {
  try {
    const root = ensureProjectsRoot()
    openInWindow(win, root, activateTab)
    return root
  } catch (error) {
    reportFailure(error)
    return ''
  }
}

/** 原生目录选择器；取消返回 null，选中即写入当前身份的偏好并打开。 */
export const chooseProjectsRootForWindow = async(win: BrowserWindow): Promise<string | null> => {
  const identity = currentIdentity()
  const current = resolveRootForIdentity(identity)
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: t('teaching.workspaceChooseTitle'),
    defaultPath: current,
    properties: ['openDirectory', 'createDirectory']
  })
  if (canceled || !filePaths?.[0]) return null

  if (isDriveRoot(filePaths[0])) {
    dialog.showErrorBox(t('teaching.workspaceError'), t('dialog.driveRootWorkspaceBody'))
    return null
  }

  try {
    persistChosenRoot(identity, filePaths[0])
  } catch (error) {
    reportFailure(error)
    return null
  }
  return openProjectsRootForWindow(win)
}

export const initTeachingProjects = (
  accessor: PreferencesAccessor,
  userDataPath: string,
  provider: IdentityProvider = () => null
): void => {
  preferences = accessor
  identityProvider = provider
  applyInstallerProjectsRoot(userDataPath)

  ipcMain.handle('teaching::get-projects-root', () => {
    const identity = currentIdentity()
    const root = resolveRootForIdentity(identity)
    return !root || isDriveRoot(root) ? defaultProjectsRootFor(identity, documentsDir()) : root
  })

  ipcMain.handle('teaching::open-projects-root', (event, options?: { activateTab?: boolean }) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      try {
        return ensureProjectsRoot()
      } catch (error) {
        reportFailure(error)
        return ''
      }
    }
    return openProjectsRootForWindow(win, options?.activateTab !== false)
  })

  ipcMain.handle('teaching::choose-projects-root', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win ? chooseProjectsRootForWindow(win) : null
  })
}
