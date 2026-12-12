/**
 * P3：课程工作区根按文枢身份隔离（main/teaching/profileRoots.ts）。
 */
import { describe, it, expect } from 'vitest'
import path from 'path'
import {
  claimLegacyRootFor,
  configuredRootFor,
  defaultProjectsRootFor,
  profileRootKey,
  readLegacyRoot,
  readProfileRootMap,
  setConfiguredRootFor,
  LEGACY_ROOT_PREF,
  type WorkspaceIdentity
} from '../../../src/main/teaching/profileRoots'

const regular: WorkspaceIdentity = { key: '1:659', kind: 'regular', tenantId: 1, userId: 659 }
const education: WorkspaceIdentity = { key: '7:659', kind: 'education', tenantId: 7, userId: 659 }

const memoryPrefs = () => {
  const store: Record<string, unknown> = {}
  return {
    store,
    getItem: <T = unknown>(key: string): T => store[key] as T,
    setItem: (key: string, value: unknown) => { store[key] = value }
  }
}

describe('profile-scoped projects root', () => {
  it('uses distinct default roots for regular and education identities', () => {
    const docs = path.join('D:', 'Users', 'Yuan', 'Documents')
    expect(defaultProjectsRootFor(regular, docs)).toBe(path.join(docs, 'WenLanProjects'))
    expect(defaultProjectsRootFor(education, docs)).not.toBe(
      defaultProjectsRootFor(regular, docs)
    )
    expect(path.basename(defaultProjectsRootFor(education, docs))).toBe('WenLanProjects')
  })

  it('keys roots by tenant and user, so two profiles never share a root', () => {
    const prefs = memoryPrefs()
    setConfiguredRootFor(prefs.getItem, prefs.setItem, regular, 'D:\\personal\\WenLanProjects')
    setConfiguredRootFor(prefs.getItem, prefs.setItem, education, 'D:\\school\\WenLanProjects')

    expect(configuredRootFor(prefs.getItem, regular)).toBe('D:\\personal\\WenLanProjects')
    expect(configuredRootFor(prefs.getItem, education)).toBe('D:\\school\\WenLanProjects')
    expect(readProfileRootMap(prefs.getItem)['1:659']).toBe('D:\\personal\\WenLanProjects')
  })

  it('falls back to tenantId:userId when key is missing', () => {
    expect(profileRootKey({ key: '', kind: 'education', tenantId: 7, userId: 42 })).toBe('7:42')
  })
})

describe('legacy projectsRoot migration', () => {
  it('lets the first education identity claim the old global root, then clears the source', () => {
    const prefs = memoryPrefs()
    prefs.store[LEGACY_ROOT_PREF] = 'D:\\installed\\WenLanProjects'

    expect(claimLegacyRootFor(prefs.getItem, prefs.setItem, education)).toBe(true)
    expect(configuredRootFor(prefs.getItem, education)).toBe('D:\\installed\\WenLanProjects')
    expect(readLegacyRoot(prefs.getItem)).toBe('')
    // 认领是幂等的：旧键清空后再次调用不再改写任何东西
    expect(claimLegacyRootFor(prefs.getItem, prefs.setItem, education)).toBe(false)
    expect(configuredRootFor(prefs.getItem, education)).toBe('D:\\installed\\WenLanProjects')
  })

  it('never lets a regular identity claim the education legacy root', () => {
    const prefs = memoryPrefs()
    prefs.store[LEGACY_ROOT_PREF] = 'D:\\installed\\WenLanProjects'

    expect(claimLegacyRootFor(prefs.getItem, prefs.setItem, regular)).toBe(false)
    expect(configuredRootFor(prefs.getItem, regular)).toBe('')
    expect(readLegacyRoot(prefs.getItem)).toBe('D:\\installed\\WenLanProjects')
  })

  it('does not overwrite a root the education identity already configured', () => {
    const prefs = memoryPrefs()
    prefs.store[LEGACY_ROOT_PREF] = 'D:\\installed\\WenLanProjects'
    setConfiguredRootFor(prefs.getItem, prefs.setItem, education, 'D:\\chosen\\courses')

    expect(claimLegacyRootFor(prefs.getItem, prefs.setItem, education)).toBe(false)
    expect(configuredRootFor(prefs.getItem, education)).toBe('D:\\chosen\\courses')
    expect(readLegacyRoot(prefs.getItem)).toBe('D:\\installed\\WenLanProjects')
  })

  it('rejects an invalid legacy root without consuming it', () => {
    const prefs = memoryPrefs()
    prefs.store[LEGACY_ROOT_PREF] = 'D:\\'
    const rejectDriveRoot = (root: string) => root !== 'D:\\'

    expect(claimLegacyRootFor(prefs.getItem, prefs.setItem, education, rejectDriveRoot)).toBe(false)
    expect(configuredRootFor(prefs.getItem, education)).toBe('')
    expect(readLegacyRoot(prefs.getItem)).toBe('D:\\')
  })
})
