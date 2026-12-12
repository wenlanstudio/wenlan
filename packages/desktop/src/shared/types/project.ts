/** 文览工程模型（docs/design/project-model.md v1.0）。 */

export const SPEC_TEMPLATE_VERSION = 1

export type ProjectKind = 'generic' | 'course'

/** 课程绑定：未绑定工程允许留空，登录后补写。 */
export interface CourseBinding {
  code?: string
  id?: number
  tenantId?: number
}

export interface ProjectDirs {
  doc: string
  code: string
}

/** `<工程根>/.wenlan/project.json` v2。 */
export interface ProjectManifest {
  version: 2
  kind: ProjectKind
  id: string
  name: string
  specTemplate: number
  course?: CourseBinding
  dirs?: ProjectDirs
  /** 创建该课程工程的文枢身份；按身份隔离工程根与可见性。 */
  ownerTenant?: number
  ownerUid?: number
}

/** v1 标记按 generic 读入，写规范时升级。 */
export interface LegacyProjectManifest {
  version: 1
  kind: 'wenlan-project'
}

/** `~/.wenlan/registry.json`：只登记课程工程。 */
export interface RegisteredProject {
  id: string
  root: string
  kind: 'course'
  courseCode?: string
  courseId?: number
  tenantId?: number
  name: string
  /** 归属身份，与 AuthProfile key 同源（tenantId:userId）。 */
  ownerTenant?: number
  ownerUid?: number
}

export interface ProjectRegistry {
  version: 1
  defaultRoot: string
  projects: RegisteredProject[]
}

/** renderer 侧展示的工程信息；不暴露 manifest 之外的磁盘细节。 */
export interface ProjectInfo {
  /** AI 根：课程工程内部目录上移到课程根。 */
  root: string
  kind: ProjectKind | 'none'
  name: string
  manifest: ProjectManifest | null
  specTemplate: number | null
  specOutdated: boolean
  hasSpecFiles: boolean
  isCourse: boolean
  /** 写操作被拒/失败时的说明（只读操作恒缺省）。 */
  message?: string
}

export interface InitCourseOptions {
  name?: string
  courseCode?: string
  courseId?: number
  tenantId?: number
  docDir?: string
  codeDir?: string
  /** 由 main 从当前登录身份注入，renderer 不能自报归属。 */
  ownerTenant?: number
  ownerUid?: number
}

export interface ProjectActionResult {
  ok: boolean
  root: string
  message?: string
  manifest?: ProjectManifest
  project?: RegisteredProject
}
