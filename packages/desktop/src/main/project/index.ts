/**
 * 工程模型核心（docs/design/project-model.md v1.0）。
 *
 * 纯文件操作，不依赖 Electron：renderer 经 IPC 调用，原生菜单在 main 侧直接
 * 复用同一份读写逻辑。三份数据各司其职：
 *   <root>/.wenlan/project.json —— 工程身份；
 *   ~/.wenlan/registry.json     —— 课程工程索引（教学 Tab 用）；
 *   recently-used-documents.json —— 访问轨迹（菜单最近工程用，本模块不写）。
 */
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { isDriveRoot } from 'common/filesystem/paths'
import {
  SPEC_TEMPLATE_VERSION,
  type CourseBinding,
  type InitCourseOptions,
  type LegacyProjectManifest,
  type ProjectKind,
  type ProjectActionResult,
  type ProjectInfo,
  type ProjectManifest,
  type ProjectRegistry,
  type RegisteredProject
} from '@shared/types/project'

export const PROJECT_MARKER = path.join('.wenlan', 'project.json')
export const REGISTRY_DIR = '.wenlan'
export const REGISTRY_FILE = 'registry.json'

const isDirectory = (dir: string): boolean => {
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/** v1 标记按 generic 读入；未知版本/非法内容视为无标记，绝不抛错阻塞启动。 */
export const readProjectManifest = (dir: string): ProjectManifest | null => {
  const marker = path.join(dir, PROJECT_MARKER)
  if (!isFile(marker)) return null
  try {
    const raw = JSON.parse(fs.readFileSync(marker, 'utf8')) as
      | ProjectManifest
      | LegacyProjectManifest
      | Record<string, unknown>
    if (raw.version === 1 && (raw as LegacyProjectManifest).kind === 'wenlan-project') {
      return {
        version: 2,
        kind: 'generic',
        id: '',
        name: path.basename(path.resolve(dir)),
        specTemplate: 1
      }
    }
    if (raw.version !== 2 || (raw.kind !== 'generic' && raw.kind !== 'course')) return null
    const m = raw as ProjectManifest
    return {
      version: 2,
      kind: m.kind,
      id: typeof m.id === 'string' ? m.id : '',
      name: typeof m.name === 'string' ? m.name : path.basename(path.resolve(dir)),
      specTemplate: typeof m.specTemplate === 'number' ? m.specTemplate : 1,
      course: m.course && typeof m.course === 'object' ? m.course : undefined,
      dirs: m.dirs && typeof m.dirs === 'object' ? m.dirs : undefined,
      ownerTenant: typeof m.ownerTenant === 'number' ? m.ownerTenant : undefined,
      ownerUid: typeof m.ownerUid === 'number' ? m.ownerUid : undefined
    }
  } catch {
    return null
  }
}

/** 写 manifest；course 身份只升不降，避免「更新规范」把课程工程写成普通工程。 */
export const writeProjectManifest = (
  root: string,
  patch: Partial<Omit<ProjectManifest, 'version'>> & { kind: ProjectKind }
): ProjectManifest => {
  const old = readProjectManifest(root)
  const kind = old?.kind === 'course' ? 'course' : patch.kind
  const manifest: ProjectManifest = {
    version: 2,
    kind,
    id: old?.id || patch.id || randomUUID(),
    name: patch.name || old?.name || path.basename(path.resolve(root)),
    specTemplate: patch.specTemplate ?? old?.specTemplate ?? 1,
    course: kind === 'course' ? (patch.course ?? old?.course) : undefined,
    dirs: kind === 'course' ? (patch.dirs ?? old?.dirs ?? { doc: 'doc', code: 'code' }) : undefined,
    ownerTenant:
      kind === 'course'
        ? (patch.ownerTenant ?? old?.ownerTenant)
        : undefined,
    ownerUid:
      kind === 'course'
        ? (patch.ownerUid ?? old?.ownerUid)
        : undefined
  }
  const marker = path.join(root, PROJECT_MARKER)
  fs.mkdirSync(path.dirname(marker), { recursive: true })
  fs.writeFileSync(marker, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return manifest
}

/**
 * AI 根解析：只认 course 标记，向上归并到课程锚；普通工程之间不归属。
 * 已存在的 AGENTS.md / CLAUDE.md 不再隐式定根。
 */
export const resolveRootForAi = (requestedDir: string): string => {
  const start = path.resolve(requestedDir || '')
  if (!start || !isDirectory(start)) return start
  let current = start
  while (true) {
    if (readProjectManifest(current)?.kind === 'course') return current
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return start
}

/** 兼容旧导出名；语义以 resolveRootForAi 为准。 */
export const resolveProjectRoot = resolveRootForAi

export const registryPath = (homeDir: string): string =>
  path.join(homeDir, REGISTRY_DIR, REGISTRY_FILE)

/** 默认根只作 registry 展示；课程工程可创建在任意位置。 */
export const readRegistry = (homeDir: string): ProjectRegistry => {
  const file = registryPath(homeDir)
  const fallback: ProjectRegistry = {
    version: 1,
    defaultRoot: path.join(homeDir, 'WenLanProjects'),
    projects: []
  }
  if (!isFile(file)) return fallback
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ProjectRegistry>
    if (raw.version !== 1 || !Array.isArray(raw.projects)) return fallback
    return {
      version: 1,
      defaultRoot: typeof raw.defaultRoot === 'string' ? raw.defaultRoot : fallback.defaultRoot,
      projects: raw.projects
        .filter(
          (p): p is RegisteredProject =>
            Boolean(p && typeof p.id === 'string' && typeof p.root === 'string' && p.kind === 'course')
        )
        .map(p => ({
          ...p,
          ownerTenant: typeof p.ownerTenant === 'number' ? p.ownerTenant : undefined,
          ownerUid: typeof p.ownerUid === 'number' ? p.ownerUid : undefined
        }))
    }
  } catch {
    return fallback
  }
}

export const writeRegistry = (homeDir: string, registry: ProjectRegistry): void => {
  const file = registryPath(homeDir)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(registry, null, 2)}\n`, 'utf8')
}

const register = (homeDir: string, root: string, manifest: ProjectManifest): RegisteredProject => {
  const registry = readRegistry(homeDir)
  const project: RegisteredProject = {
    id: manifest.id,
    root: path.resolve(root),
    kind: 'course',
    courseCode: manifest.course?.code,
    courseId: manifest.course?.id,
    tenantId: manifest.course?.tenantId,
    name: manifest.name,
    ownerTenant: manifest.ownerTenant,
    ownerUid: manifest.ownerUid
  }
  const rest = registry.projects.filter(p => p.id !== project.id && p.root !== project.root)
  writeRegistry(homeDir, { ...registry, projects: [project, ...rest] })
  return project
}

const unregister = (homeDir: string, root: string, id: string): void => {
  const registry = readRegistry(homeDir)
  const projects = registry.projects.filter(p => p.id !== id && p.root !== path.resolve(root))
  if (projects.length !== registry.projects.length) {
    writeRegistry(homeDir, { ...registry, projects })
  }
}

/**
 * 只返回仍带 course 标记的登记项，避免删除目录后教学 Tab 出现幽灵项。
 * 传入 owner 时按身份严格过滤：未按该身份创建（或归属缺失）的工程不展示。
 */
export const listRegisteredProjects = (
  homeDir: string,
  owner?: { tenantId: number; userId: number }
): RegisteredProject[] =>
  readRegistry(homeDir).projects.filter(
    p =>
      readProjectManifest(p.root)?.kind === 'course' &&
      (!owner || (p.ownerTenant === owner.tenantId && p.ownerUid === owner.userId))
  )

const fail = (root: string, message: string): ProjectActionResult => ({ ok: false, root, message })

/** 向上检测任意 marker（含 v1）：禁止嵌套工程。 */
const findAncestorMarker = (dir: string, includeSelf: boolean): string => {
  let current = path.resolve(dir)
  if (!includeSelf) current = path.dirname(current)
  while (true) {
    if (isFile(path.join(current, PROJECT_MARKER))) return current
    if (isDriveRoot(current)) return ''
    const parent = path.dirname(current)
    if (parent === current) return ''
    current = parent
  }
}

export const initCourseProject = (
  requestedDir: string,
  homeDir: string,
  options: InitCourseOptions = {}
): ProjectActionResult => {
  const root = path.resolve(requestedDir || '')
  if (!root || !isDirectory(root)) return fail(root, 'Invalid directory.')
  if (isDriveRoot(root)) return fail(root, 'A volume root cannot be a course project.')
  const ancestor = findAncestorMarker(root, false)
  if (ancestor) return fail(root, `Nested projects are not allowed (parent: ${ancestor}).`)

  const existing = readProjectManifest(root)
  if (existing?.kind === 'course') {
    // 存量课程工程首次由登录身份打开时补齐归属；已有归属绝不覆盖。
    const needsOwner =
      existing.ownerTenant == null || existing.ownerUid == null
    const manifest =
      needsOwner && options.ownerTenant != null && options.ownerUid != null
        ? writeProjectManifest(root, {
          kind: 'course',
          ownerTenant: existing.ownerTenant ?? options.ownerTenant,
          ownerUid: existing.ownerUid ?? options.ownerUid
        })
        : existing
    const project = register(homeDir, root, manifest)
    return { ok: true, root, manifest, project }
  }

  const course: CourseBinding = {
    code: options.courseCode,
    id: options.courseId,
    tenantId: options.tenantId
  }
  const dirs = {
    doc: options.docDir || 'doc',
    code: options.codeDir || 'code'
  }
  try {
    for (const name of [dirs.doc, dirs.code]) {
      const target = path.resolve(root, name)
      if (target === root || !target.startsWith(`${root}${path.sep}`)) {
        return fail(root, 'Invalid course subdirectory.')
      }
      fs.mkdirSync(target, { recursive: true })
    }
  } catch (error) {
    return fail(root, String(error instanceof Error ? error.message : error))
  }

  const manifest = writeProjectManifest(root, {
    kind: 'course',
    id: existing?.id,
    name: options.name || existing?.name || path.basename(root),
    specTemplate: existing?.specTemplate ?? SPEC_TEMPLATE_VERSION,
    course,
    dirs,
    ownerTenant: options.ownerTenant,
    ownerUid: options.ownerUid
  })
  const project = register(homeDir, root, manifest)
  return { ok: true, root, manifest, project }
}

/** 只删标记与登记，保留 doc/ code/ 全部文件。 */
export const deinitCourseProject = (requestedDir: string, homeDir: string): ProjectActionResult => {
  const root = resolveRootForAi(requestedDir)
  const manifest = readProjectManifest(root)
  if (!manifest || manifest.kind !== 'course') {
    return fail(root, 'Not a course project.')
  }
  try {
    fs.rmSync(path.join(root, PROJECT_MARKER), { force: true })
  } catch (error) {
    return fail(root, String(error instanceof Error ? error.message : error))
  }
  unregister(homeDir, root, manifest.id)
  return { ok: true, root }
}

/** 自动写规范 forbidden 区：盘根、node_modules、.git、userData。 */
export const isForbiddenSpecRoot = (root: string, userDataPath: string): boolean => {
  const resolved = path.resolve(root || '')
  if (!resolved || isDriveRoot(resolved)) return true
  const segments = resolved.split(path.sep)
  if (segments.includes('node_modules') || segments.includes('.git')) return true
  if (!userDataPath) return false
  const userData = path.resolve(userDataPath)
  return resolved === userData || resolved.startsWith(`${userData}${path.sep}`)
}

export const getProjectInfo = (requestedDir: string): ProjectInfo => {
  const root = resolveRootForAi(requestedDir)
  const manifest = readProjectManifest(root)
  const name = manifest?.name || path.basename(root)
  return {
    root,
    kind: manifest?.kind ?? 'none',
    name,
    manifest,
    specTemplate: manifest?.specTemplate ?? null,
    specOutdated: Boolean(manifest && manifest.specTemplate < SPEC_TEMPLATE_VERSION),
    hasSpecFiles: isFile(path.join(root, 'AGENTS.md')) && isFile(path.join(root, 'CLAUDE.md')),
    isCourse: manifest?.kind === 'course'
  }
}

/**
 * 状态栏徽标显式建档（project-model.md §6）：打开文件夹即工程，身份文件懒生成；
 * 本入口把生成时机提前到用户点击。已有身份原样返回；禁写根拒绝。
 * 规范文件的生成与否由调用方按 §5 的一次性确认另行处理。
 */
export const ensureProjectIdentity = (
  requestedDir: string,
  userDataPath: string
): ProjectActionResult => {
  const root = resolveRootForAi(requestedDir)
  if (isForbiddenSpecRoot(root, userDataPath)) {
    return fail(root, 'Spec files are not allowed in this directory.')
  }
  if (readProjectManifest(root)) return { ok: true, root }
  try {
    writeProjectManifest(root, { kind: 'generic', specTemplate: SPEC_TEMPLATE_VERSION })
  } catch (error) {
    return fail(root, String(error instanceof Error ? error.message : error))
  }
  return { ok: true, root }
}
