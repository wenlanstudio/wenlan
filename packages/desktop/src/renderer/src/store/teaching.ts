import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { StudentMarkdown, StudentRelease } from '@shared/types/auth'
import { t } from '@/i18n'
import { useEditorStore } from './editor'
import { useAuthStore } from './auth'
import bus from '../bus'

/**
 * 教育版叠加态的共享状态。
 *
 * 承担：发布对话框与版本指纹、学生端讲义副本（落盘课程工作区，可加笔记）。
 * 不持有 token：admin-api 一律走 window.auth.request。
 */

export interface PublishPrefill {
  courseId?: number
  /** 发布目标文件路径。右键 / 侧栏多选时传入；不传则回落到当前打开文件。 */
  pathname?: string
  pathnames?: string[]
}

/**
 * 发布落点：t_document kind=handout（2026-12-19 旧链退役）。
 * 新链无版本概念——写即发布、学生实时读；本地只记文档 id 与已授权班级。
 */
export interface LastPublish {
  documentId: number
  releaseCount: number
  contentHash: string
}

/** 发布时按文档路径记在 localStorage 的本地元数据。旧链 meta 无 documentId，读取时按新建处理。 */
export interface SavedPublishMeta extends LastPublish {
  courseId: number
  classIds: number[]
}

/**
 * 学生端当前打开的讲义（落盘副本：真实 docPath 可写——学生加笔记批注，
 * 「还原服务端版本」强制重拉覆盖；状态栏与教学树共用）。
 */
export interface OpenedRelease {
  releaseId: number
  materialName: string
  courseName: string
  versionNo: number
  docPath: string
  fileName: string
  courseKey: string
  /** true = 命中同 releaseId 旧副本原样保留（学生笔记没被覆盖）。 */
  kept: boolean
}

/** 轻量内容指纹（FNV-1a 32 位）。只用于「内容是否变化」的本地判断，不参与服务端校验。 */
export const hashContent = (text: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const META_PREFIX = 'wenlan.teaching.publish.'

const readMeta = (pathname: string): SavedPublishMeta | null => {
  try {
    const raw = localStorage.getItem(META_PREFIX + pathname)
    return raw ? (JSON.parse(raw) as SavedPublishMeta) : null
  } catch {
    return null
  }
}

const writeMeta = (pathname: string, meta: SavedPublishMeta): void => {
  try {
    localStorage.setItem(META_PREFIX + pathname, JSON.stringify(meta))
  } catch {
    // localStorage 不可用时只是记不住指纹（下次按内容已变处理），不影响发布本身。
  }
}

export const useTeachingStore = defineStore('teaching', () => {
  const publishVisible = ref(false)
  const prefill = ref<PublishPrefill>({})
  const lastPublish = ref<LastPublish | null>(null)
  /** 学生端当前打开的讲义副本（状态栏与教学树共用）。 */
  const openedRelease = ref<OpenedRelease | null>(null)

  /**
   * 学生端：拉讲义原文（服务端 `original` 变体），落盘课程工作区并以真实 docPath
   * 打开——讲义是**可写副本**（学生加笔记批注），「还原服务端版本」强制重拉覆盖
   * （发布定格：服务端是内容权威）。
   */
  const openStudentRelease = async(release: StudentRelease): Promise<string> => {
    // 教学云文档新链：按文档 id 读实时正文（ACL + 名单校验，到点前服务端裁答案）。
    // 旧 releaseId 在 teachingTree 里已映射成文档 id，这里直接复用。
    const res = await window.auth.request<{ id: number; content: string; redacted: boolean }>({
      url: '/document/handout/student/get',
      params: { id: release.releaseId }
    })
    if (!res.ok) {
      return res.error ?? `HTTP ${res.status}`
    }
    const data: StudentMarkdown = {
      releaseId: res.data?.id ?? release.releaseId,
      purpose: 1,
      variant: 'original',
      md: res.data?.content ?? ''
    }
    if (!data?.md) {
      return t('teachingLab.copyEmpty')
    }
    const courseKey = (release.courseCode || release.courseName || 'course').trim() || 'course'
    const fileName = `${(release.materialName || '讲义').trim()}.md`
    let put: { docPath: string; kept: boolean; conflict: boolean }
    try {
      put = await window.teachingWorkspace.labCopyPut({
        courseKey,
        fileName,
        content: data.md,
        releaseId: release.releaseId,
        // 重下：本地已有旧副本且将覆盖时，先返回 conflict，交用户确认。
        confirmOverwrite: true
      })
      if (put.conflict && !window.confirm(t('teachingLab.overwriteConfirm'))) {
        // 用户取消：保留本地副本，但仍打开已有文件（不覆盖）。
        put = { docPath: put.docPath, kept: true, conflict: false }
      } else if (put.conflict) {
        // 用户确认覆盖：带 force 重写。
        put = await window.teachingWorkspace.labCopyPut({
          courseKey,
          fileName,
          content: data.md,
          releaseId: release.releaseId,
          force: true
        })
      }
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
    window.electron.ipcRenderer.send('mt::open-file', put.docPath)
    openedRelease.value = {
      releaseId: release.releaseId,
      materialName: release.materialName,
      courseName: release.courseName,
      versionNo: release.versionNo,
      docPath: put.docPath,
      fileName,
      courseKey,
      kept: put.kept
    }
    return ''
  }

  /**
   * 「还原服务端版本」（教学菜单 / 命令面板）：当前打开的讲义副本强制重拉覆盖——
   * 发布定格下服务端是内容权威，本地只是笔记面。
   */
  const restoreCurrentDoc = async(): Promise<string> => {
    const rel = openedRelease.value
    if (!rel?.docPath) {
      return t('teachingLab.noLab')
    }
    const res = await window.auth.request<{ id: number; content: string; redacted: boolean }>({
      url: '/document/handout/student/get',
      params: { id: rel.releaseId }
    })
    if (!res.ok) return res.error ?? `HTTP ${res.status}`
    const put = await window.teachingWorkspace.labCopyPut({
      courseKey: rel.courseKey,
      fileName: rel.fileName,
      content: res.data?.content ?? '',
      releaseId: rel.releaseId,
      force: true
    })
    // 重开前先关掉同路径 tab，让引擎按新内容重新加载。
    const editor = useEditorStore()
    const current = editor.currentFile
    if (current && current.pathname === put.docPath) editor.FORCE_CLOSE_TAB(current)
    window.electron.ipcRenderer.send('mt::open-file', put.docPath)
    return ''
  }

  // localStorage 不是响应式的：每次写元数据递增，让读元数据的 computed 重新求值
  const metaRev = ref(0)

  const openPublish = (options: PublishPrefill = {}): void => {
    // 纵深防御：可见入口都已按教师判据裁剪，直接发 id / 调 store 也不能越权开窗。
    if (!useAuthStore().isEducationUser) return
    prefill.value = options
    publishVisible.value = true
    bus.emit('teaching::publish-opened', options)
  }

  const closePublish = (): void => {
    publishVisible.value = false
  }

  const metaFor = (pathname: string): SavedPublishMeta | null => {
    void metaRev.value
    return readMeta(pathname)
  }

  const remember = (pathname: string, meta: SavedPublishMeta): void => {
    writeMeta(pathname, meta)
    metaRev.value++
    lastPublish.value = {
      documentId: meta.documentId,
      releaseCount: meta.releaseCount,
      contentHash: meta.contentHash
    }
  }

  const restoreLast = (pathname: string): void => {
    const meta = readMeta(pathname)
    if (!meta) {
      lastPublish.value = null
      return
    }
    // 旧链 meta 没有 documentId：不显示状态栏指示，发布时按新建处理。
    lastPublish.value = meta.documentId
      ? {
          documentId: meta.documentId,
          releaseCount: meta.releaseCount,
          contentHash: meta.contentHash
        }
      : null
  }

  return {
    publishVisible,
    prefill,
    lastPublish,
    openedRelease,
    openPublish,
    closePublish,
    openStudentRelease,
    metaFor,
    remember,
    restoreLast,
    restoreCurrentDoc
  }
})
