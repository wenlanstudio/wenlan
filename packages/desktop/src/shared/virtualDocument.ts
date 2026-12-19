/**
 * 内存型文档的判定（云端文档 cloud-docs-local §4）。
 *
 * 云端文档 tab 不落盘：virtual 标记让整条磁盘链短路（会话恢复 / 文件树 /
 * watcher / 全文搜索 / quick open / 最近文件 / 自动保存）；另存为与导出
 * 放行，以 `isCloudTab` 显式分支。
 *
 * 本模块零依赖、跨进程共用（主进程闸门与渲染层短路都从这里判定），
 * 保证"是不是内存文档"只有一处语义。
 */

/**
 * 文档是不是内存型（跨进程唯一判定）：只认显式 virtual 标记。
 * 入参放宽到带 pathname 的 tab 形状，磁盘路径不参与判定。
 */
export const isVirtualDocument = (
  doc: { pathname?: string | null; virtual?: boolean } | null | undefined
): boolean => !!doc && doc.virtual === true

/**
 * 云端文档 tab 判定（cloud-docs-local §4）：云端 tab 带 virtual（复用整条
 * 磁盘短路），但允许另存为 / 导出 / 云端自动保存——凡 virtual 语义需要放行
 * 的分支，以本判定显式分支。
 */
export const isCloudTab = (doc: { cloudId?: string } | null | undefined): boolean =>
  !!doc && typeof doc.cloudId === 'string' && doc.cloudId !== ''
