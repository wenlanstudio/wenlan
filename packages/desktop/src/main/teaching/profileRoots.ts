/**
 * 按身份隔离的课程工作区根（P3）。
 *
 * 这里只放纯函数：不依赖 Electron，便于单测。真正的目录创建/锚点写入与
 * IPC 注册在 projectsRoot.ts。偏好键 `projectsRootsByProfile` 是唯一真源，
 * key 与 AuthProfile 一致（`${tenantId}:${userId}`）。
 */
import os from 'os'
import path from 'path'
import type { AuthIdentity } from '@shared/types/auth'

export const PROFILE_ROOTS_PREF = 'projectsRootsByProfile'
/** P3 之前的全局课程工作区根；保留为迁移来源，不再作为运行期真源。 */
export const LEGACY_ROOT_PREF = 'projectsRoot'
export const WORKSPACE_DIR_NAME = 'WenLanProjects'
export const ANONYMOUS_IDENTITY_KEY = '0:0'

export type WorkspaceIdentityKind = AuthIdentity['kind'] | 'anonymous'

export interface WorkspaceIdentity {
  key: string
  kind: WorkspaceIdentityKind
  tenantId?: number
  userId?: number
}

export const anonymousWorkspaceIdentity = (): WorkspaceIdentity => ({
  key: ANONYMOUS_IDENTITY_KEY,
  kind: 'anonymous',
  tenantId: 0,
  userId: 0
})

const asPath = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export const profileRootKey = (identity: WorkspaceIdentity): string =>
  identity.key || `${identity.tenantId ?? 0}:${identity.userId ?? 0}`

/**
 * 常规用户落在个人文档目录，教育用户落在主目录；两者互不共用同一个根。
 * documentsDir 由调用方注入（main 侧取 app.getPath('documents')），便于单测。
 */
export const defaultProjectsRootFor = (
  identity: WorkspaceIdentity,
  documentsDir: string = path.join(os.homedir(), 'Documents')
): string => {
  if (identity.kind === 'regular') {
    return path.join(asPath(documentsDir) || path.join(os.homedir(), 'Documents'), WORKSPACE_DIR_NAME)
  }
  return path.join(os.homedir(), WORKSPACE_DIR_NAME)
}

export type ProfileRootMap = Record<string, string>

export const readProfileRootMap = (
  getItem: <T = unknown>(key: string) => T
): ProfileRootMap => {
  const raw = getItem<unknown>(PROFILE_ROOTS_PREF)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: ProfileRootMap = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const dir = asPath(value)
    if (key && dir) result[key] = dir
  }
  return result
}

/** 只读解析：不落盘、不建目录。 */
export const configuredRootFor = (
  getItem: <T = unknown>(key: string) => T,
  identity: WorkspaceIdentity
): string => readProfileRootMap(getItem)[profileRootKey(identity)] ?? ''

export const setConfiguredRootFor = (
  getItem: <T = unknown>(key: string) => T,
  setItem: (key: string, value: unknown) => void,
  identity: WorkspaceIdentity,
  root: string
): void => {
  const next = readProfileRootMap(getItem)
  next[profileRootKey(identity)] = asPath(root)
  setItem(PROFILE_ROOTS_PREF, next)
}

/** 读取 P3 前全局根（迁移来源）。空值/非字符串一律视为无历史配置。 */
export const readLegacyRoot = (getItem: <T = unknown>(key: string) => T): string =>
  asPath(getItem<string>(LEGACY_ROOT_PREF))

/**
 * 教育身份首次解析根时认领历史全局根：把旧值写进该身份的 per-profile 配置，
 * 再清空旧键，避免它成为第二份真源。常规身份不认领（个人文档目录语义不同）。
 * 盘根等无效值由调用方通过 isValid 过滤；返回是否发生了迁移。
 */
export const claimLegacyRootFor = (
  getItem: <T = unknown>(key: string) => T,
  setItem: (key: string, value: unknown) => void,
  identity: WorkspaceIdentity,
  isValid: (root: string) => boolean = () => true
): boolean => {
  if (identity.kind !== 'education') return false
  if (configuredRootFor(getItem, identity)) return false
  const legacy = readLegacyRoot(getItem)
  if (!legacy || !isValid(legacy)) return false
  setConfiguredRootFor(getItem, setItem, identity, legacy)
  setItem(LEGACY_ROOT_PREF, '')
  return true
}
