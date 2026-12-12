/**
 * 课程工程归属护栏（P3）。
 *
 * 打开带 ownerTenant/ownerUid 的课程工程时校验当前文枢身份。不一致时：
 * - 本机保存了对应身份 → 询问是否切换后打开；
 * - 没有对应身份 → 提示先登录该身份。
 * 普通文件夹与未标归属的存量工程不受影响。
 */
import { dialog } from 'electron'
import { getAuthManager } from '../auth'
import { readProjectManifest, resolveRootForAi } from '../project'
import { t } from '../i18n'
import type { ProjectManifest } from '@shared/types/project'

const hasOwner = (
  manifest: ProjectManifest | null
): manifest is ProjectManifest & { ownerTenant: number; ownerUid: number } =>
  manifest?.kind === 'course' &&
  typeof manifest.ownerTenant === 'number' &&
  typeof manifest.ownerUid === 'number'

const ownerKey = (manifest: ProjectManifest & { ownerTenant: number; ownerUid: number }): string =>
  `${manifest.ownerTenant}:${manifest.ownerUid}`

/**
 * @returns true = 可以继续打开；false = 已提示用户并中止。
 */
export const guardCourseOwner = async(requestedRoot: string): Promise<boolean> => {
  const root = resolveRootForAi(requestedRoot)
  const manifest = readProjectManifest(root)
  if (!hasOwner(manifest)) return true

  const auth = getAuthManager()
  const identity = auth.getIdentity()
  if (
    identity &&
    identity.tenantId === manifest.ownerTenant &&
    identity.userId === manifest.ownerUid
  ) {
    return true
  }

  const key = ownerKey(manifest)
  const profile = auth.findProfile(key)
  if (!profile) {
    dialog.showErrorBox(t('teaching.courseOwnerMismatchTitle'), t('teaching.courseOwnerMissing'))
    return false
  }

  const answer = await dialog.showMessageBox({
    type: 'question',
    title: t('teaching.courseOwnerMismatchTitle'),
    message: t('teaching.courseOwnerMismatchBody'),
    buttons: [t('teaching.courseOwnerSwitchAndOpen'), t('dialog.cancel')],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  })
  if (answer.response !== 0) return false

  const switched = await auth.switchProfile(key)
  if (!switched.ok) {
    dialog.showErrorBox(t('teaching.courseOwnerMismatchTitle'), switched.error)
  }
  return switched.ok
}
