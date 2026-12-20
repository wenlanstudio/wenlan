<template>
  <div class="teaching-tree">
    <div class="teaching-tree-title">
      {{ isStudent ? t('teaching.myCourses') : t('teaching.workspace') }}
    </div>

    <div class="teaching-tree-body">
      <div
        v-if="!loggedIn"
        class="teaching-tree-hint"
      >
        {{ t('teaching.loginRequired') }}
      </div>
      <div
        v-else-if="loading"
        class="teaching-tree-hint"
      >
        …
      </div>
      <div
        v-else-if="error"
        class="teaching-tree-hint error"
        :title="error"
      >
        {{ error }}
      </div>

      <template v-else-if="isStudent">
        <div
          v-if="studentGroups.length === 0"
          class="teaching-tree-hint"
        >
          {{ t('teaching.emptyCourse') }}
        </div>
        <div
          v-for="group in studentGroups"
          :key="group.courseId"
          class="course-node"
        >
          <div
            class="course-row"
            @click="toggleGroup(group.courseId)"
          >
            <span class="chevron">{{ expanded[group.courseId] ? '▾' : '▸' }}</span>
            <span class="course-name">{{ group.name }}</span>
          </div>
          <div v-if="expanded[group.courseId]">
            <div
              v-for="release in group.items"
              :key="release.releaseId"
              class="material-row"
              :class="{ active: openedRelease?.releaseId === release.releaseId }"
              :title="release.materialName"
              @click="openStudent(release)"
            >
              {{ release.materialName }}
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <div
          v-if="courses.length === 0"
          class="teaching-tree-hint"
        >
          {{ t('teaching.emptyCourse') }}
        </div>
        <div
          v-for="course in courses"
          :key="course.id"
          class="course-node"
        >
          <div
            class="course-row"
            @click="toggleCourse(course.id)"
          >
            <span class="chevron">{{ expanded[course.id] ? '▾' : '▸' }}</span>
            <span class="course-name">{{ course.name }}</span>
            <button
              class="course-add"
              type="button"
              title="新建教学云文档"
              @click.stop="createHandout(course.id)"
            >
              ＋
            </button>
          </div>
          <div v-if="expanded[course.id]">
            <div class="group-row">
              {{ t('teaching.doc') }}
            </div>
            <div
              v-if="!materials[course.id]"
              class="group-row loading"
            >
              …
            </div>
            <div
              v-else-if="(materials[course.id] || []).length === 0"
              class="group-row loading"
            >
              {{ t('teaching.emptyMaterial') }}
            </div>
            <template v-else>
              <div
                v-for="material in materials[course.id] || []"
                :key="material.id"
                class="material-row"
                :title="material.name"
                @click="openPublish(course.id, material)"
              >
                <span class="material-name">{{ material.name }}</span>
                <button
                  class="material-acl"
                  type="button"
                  title="设置可见班级"
                  @click.stop="configureAcl(course.id, material)"
                >
                  ◉
                </button>
              </div>
            </template>
            <div class="group-row muted">
              {{ t('teaching.code') }}
            </div>
          </div>
        </div>
      </template>

      <!-- 本地课程工程（registry）：服务端树之外的一期接法；不替代发布/下发。 -->
      <div
        v-if="loggedIn && visibleLocalProjects.length"
        class="local-projects"
      >
        <div class="group-row">
          {{ t('project.localProjects') }}
        </div>
        <div
          v-for="item in visibleLocalProjects"
          :key="item.id"
          class="material-row"
          :title="item.root"
          @click="openLocalProject(item.root)"
        >
          {{ item.name }}
          <span
            v-if="!item.courseCode && !item.courseId"
            class="local-unbound"
          >
            · {{ t('project.unbound') }}
          </span>
        </div>
      </div>
    </div>

    <!-- 新建教学云文档标题（Electron 禁用 window.prompt） -->
    <el-dialog
      v-model="createDialogVisible"
      title="新建教学云文档"
      width="420px"
      append-to-body
      @opened="focusCreateTitle"
    >
      <div class="acl-dialog-label">标题</div>
      <el-input
        v-model="createTitle"
        placeholder="未命名讲义"
        maxlength="200"
        @keyup.enter="confirmCreate"
      />
      <template #footer>
        <el-button @click="createDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          @click="confirmCreate"
        >
          确定
        </el-button>
      </template>
    </el-dialog>

    <!-- 设置可见班级（多选，替代 prompt 逗号输入） -->
    <el-dialog
      v-model="aclDialogVisible"
      :title="`「${aclTarget?.name ?? ''}」可见班级`"
      width="480px"
      append-to-body
    >
      <div class="acl-dialog-label">勾选可见的教学班（不勾选=不授权）</div>
      <el-checkbox-group v-model="aclSelected">
        <el-checkbox
          v-for="item in aclClasses"
          :key="item.id"
          :value="item.id"
        >
          {{ item.name }}
        </el-checkbox>
      </el-checkbox-group>
      <template #footer>
        <el-button @click="aclDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          @click="confirmAcl"
        >
          确定
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
/**
 * 教学 tab 的独立树（D10 / ADR-22），按学生/教师分流两套数据源：
 *
 * - 教师：课程 → 讲义（simple-list），点击预填发布对话框；
 * - 学生：我的课程 → 讲义（student/releases），点击拉服务端讲义原文，
 *   落盘课程工作区后作为可写副本开进同一套编辑器壳。
 *
 * 与常规「文件」tab 的 openFolder 根完全隔离，不混根；coursework 本地副本
 * 不出现在任何树里（E3/E4 才接管）。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import type { StudentRelease } from '@shared/types/auth'
import type { RegisteredProject } from '@shared/types/project'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/auth'
import { useTeachingStore } from '@/store/teaching'
import { naturalCompare } from '@/store/treeCtrl'

interface SimpleItem {
  id: number
  name: string
}

/** 教学云文档列表项（GET /document/handout/list 与 /student/list 共用形状） */
interface HandoutItem {
  id: number
  courseId: number
  courseName: string | null
  courseCode: string | null
  title: string
  answerRevealAt: string | null
  updateTime: string
}

interface StudentGroup {
  courseId: number
  name: string
  items: StudentRelease[]
}

const auth = useAuthStore()
const teachingStore = useTeachingStore()
const { state, isStudent } = storeToRefs(auth)
const { openedRelease } = storeToRefs(teachingStore)
const loggedIn = computed(() => state.value.loggedIn)
/** 身份切换时 loggedIn 不变，但本地课程工程列表要按新身份重拉。 */
const profileKey = computed(() => state.value.profileKey ?? null)

const courses = ref<SimpleItem[]>([])
const materials = reactive<Record<number, SimpleItem[] | undefined>>({})
const releases = ref<StudentRelease[]>([])
const expanded = reactive<Record<number, boolean>>({})
const loading = ref(false)
const error = ref('')
const localProjects = ref<RegisteredProject[]>([])

/** 学生只看已参加课程（按 courseId / courseCode 对齐 server 发布）；教师看全部。 */
const visibleLocalProjects = computed(() => {
  if (!isStudent.value) return localProjects.value
  const ids = new Set(releases.value.map(r => r.courseId))
  const codes = new Set(
    releases.value.map(r => r.courseCode).filter((c): c is string => Boolean(c))
  )
  return localProjects.value.filter(
    p =>
      (p.courseId != null && ids.has(p.courseId)) ||
      (p.courseCode != null && codes.has(p.courseCode))
  )
})

const loadLocalProjects = async (): Promise<void> => {
  if (!window.project) return
  try {
    localProjects.value = [...(await window.project.listRegistered())].sort((a, b) =>
      naturalCompare(a.name, b.name)
    )
  } catch {
    localProjects.value = []
  }
}

const openLocalProject = async (root: string): Promise<void> => {
  if (!window.project) return
  try {
    await window.project.openRoot(root)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const studentGroups = computed<StudentGroup[]>(() => {
  const groups = new Map<number, StudentGroup>()
  for (const release of releases.value) {
    let group = groups.get(release.courseId)
    if (!group) {
      group = {
        courseId: release.courseId,
        name: release.courseName,
        items: []
      }
      groups.set(release.courseId, group)
    }
    group.items.push(release)
  }
  // 展示序 = 名称自然序（与文件树 #27 同口径）：服务端返回序不承担展示职责。
  const out = [...groups.values()]
  for (const group of out) {
    group.items.sort((a, b) => naturalCompare(a.materialName, b.materialName))
  }
  return out.sort((a, b) => naturalCompare(a.name, b.name))
})

/** 教师的教学云文档全量（一次拉回，按 courseId 分组到 courses/materials） */
const handouts = ref<HandoutItem[]>([])

const loadTeacher = async (): Promise<void> => {
  const res = await window.auth.request<HandoutItem[]>({
    url: '/document/handout/list'
  })
  if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
  const list = res.data ?? []
  handouts.value = list
  // 课程从文档自带 courseId/courseName 推导（不再单独调 course/simple-list）
  const byCourse = new Map<number, SimpleItem>()
  for (const doc of list) {
    if (doc.courseId != null && !byCourse.has(doc.courseId)) {
      byCourse.set(doc.courseId, {
        id: doc.courseId,
        name: doc.courseName || `课程 ${doc.courseId}`
      })
    }
  }
  courses.value = [...byCourse.values()].sort((a, b) => naturalCompare(a.name, b.name))
  // 每组讲义直接填好，展开时不再发请求
  for (const course of courses.value) {
    materials[course.id] = list
      .filter(d => d.courseId === course.id)
      .map(d => ({ id: d.id, name: d.title }))
      .sort((a, b) => naturalCompare(a.name, b.name))
  }
}

/** 学生可读的教学云文档（新链：ACL 命中，实时读）→ 映射成现有 StudentRelease 形状 */
const loadStudent = async (): Promise<void> => {
  const res = await window.auth.request<HandoutItem[]>({
    url: '/document/handout/student/list'
  })
  if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
  releases.value = (res.data ?? []).map(doc => ({
    releaseId: doc.id,
    materialId: doc.id,
    materialName: doc.title,
    versionNo: 0,
    classId: 0,
    className: '',
    courseId: doc.courseId,
    courseName: doc.courseName || `课程 ${doc.courseId}`,
    courseCode: doc.courseCode,
    purpose: 1,
    publishTime: doc.updateTime
  }))
}

const loadAll = async (): Promise<void> => {
  loading.value = true
  error.value = ''
  try {
    await loadLocalProjects()
    if (isStudent.value) await loadStudent()
    else await loadTeacher()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

/** 同一课程并发点击只发一次；拿到新数据前旧列表照常显示，失败也保留旧数据 */
const materialLoads = new Map<number, Promise<void>>()

const loadMaterials = (courseId: number, silent: boolean): Promise<void> => {
  // 教学云文档在 loadTeacher 已按课程分组缓存，展开直接刷新不再发请求。
  // 静默刷新时重新拉一次全量（教师可能在别处改了文档），保证实时可见。
  const inFlight = materialLoads.get(courseId)
  if (inFlight) return inFlight
  const task = (async () => {
    try {
      if (!silent) {
        // 首次展开：用缓存即可（loadTeacher 已填好）
        if (materials[courseId] === undefined) materials[courseId] = []
        return
      }
      // 静默刷新：重拉全量并重建分组
      const res = await window.auth.request<HandoutItem[]>({
        url: '/document/handout/list'
      })
      if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
      const list = res.data ?? []
      handouts.value = list
      materials[courseId] = list
        .filter(d => d.courseId === courseId)
        .map(d => ({ id: d.id, name: d.title }))
        .sort((a, b) => naturalCompare(a.name, b.name))
    } catch (e) {
      // 静默刷新失败保留旧列表；首次加载失败才提示
      if (!silent) {
        if (materials[courseId] === undefined) materials[courseId] = []
        error.value = (e as Error).message
      }
    } finally {
      materialLoads.delete(courseId)
    }
  })()
  materialLoads.set(courseId, task)
  return task
}

const toggleCourse = async (courseId: number): Promise<void> => {
  expanded[courseId] = !expanded[courseId]
  if (!expanded[courseId]) return
  // 每次展开都重新拉取；已有数据时静默刷新（不显示 …，不清空、失败保留旧数据）
  await loadMaterials(courseId, materials[courseId] !== undefined)
}

/** 每次展开课程按 courseId 重新拉取学生发布列表；同一课程并发点击只发一次 */
const studentLoads = new Map<number, Promise<void>>()

const reloadStudentForCourse = (courseId: number, silent: boolean): Promise<void> => {
  const inFlight = studentLoads.get(courseId)
  if (inFlight) return inFlight
  const task = (async () => {
    try {
      const res = await window.auth.request<HandoutItem[]>({
        url: '/document/handout/student/list'
      })
      if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
      // 只替换 releases，不动 expanded；失败时旧列表原样保留
      releases.value = (res.data ?? []).map(doc => ({
        releaseId: doc.id,
        materialId: doc.id,
        materialName: doc.title,
        versionNo: 0,
        classId: 0,
        className: '',
        courseId: doc.courseId,
        courseName: doc.courseName || `课程 ${doc.courseId}`,
        courseCode: doc.courseCode,
        purpose: 1,
        publishTime: doc.updateTime
      }))
      if (!silent) error.value = ''
    } catch (e) {
      if (!silent) error.value = (e as Error).message
    } finally {
      studentLoads.delete(courseId)
    }
  })()
  studentLoads.set(courseId, task)
  return task
}

const toggleGroup = (courseId: number): void => {
  expanded[courseId] = !expanded[courseId]
  if (!expanded[courseId]) return
  // 每次展开都重新拉取；已有数据时静默刷新（不清空、失败保留旧数据）
  void reloadStudentForCourse(courseId, studentGroups.value.length > 0)
}

/**
 * 教师点击教学云文档：直接打开云端编辑器（复用个人云文档同一套 tab/保存链）。
 * 教学云文档 = t_document 一行，保存走 /document/save，与本地版 cloudDocs 完全兼容。
 * 右键「设置可见班级」走本组件的 el-dialog 多选（见 confirmAcl）。
 */
const openPublish = async (courseId: number, material: SimpleItem): Promise<void> => {
  if (!window.cloudDocs) {
    error.value = '云文档服务不可用'
    return
  }
  try {
    await window.cloudDocs.open(String(material.id))
    error.value = ''
  } catch (e) {
    error.value = (e as Error).message
  }
}

const openStudent = async (release: StudentRelease): Promise<void> => {
  error.value = await teachingStore.openStudentRelease(release)
}

/** 新建教学云文档：Electron 禁用 window.prompt，改用 el-dialog 输入标题。 */
const createDialogVisible = ref(false)
const createCourseId = ref<number | null>(null)
const createTitle = ref('未命名讲义')

const createHandout = (courseId: number): void => {
  createCourseId.value = courseId
  createTitle.value = '未命名讲义'
  createDialogVisible.value = true
}

const focusCreateTitle = (): void => {
  // el-input 自动聚焦由 autofocus 处理；这里留空只为 @opened 钩子语义。
}

const confirmCreate = async (): Promise<void> => {
  const courseId = createCourseId.value
  if (courseId == null) return
  createDialogVisible.value = false
  try {
    const res = await window.auth.request<HandoutItem>({
      url: '/document/handout/create',
      method: 'POST',
      data: { courseId, title: createTitle.value.trim() || '未命名讲义' }
    })
    if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
    await loadTeacher()
    expanded[courseId] = true
    error.value = ''
    // 新建后直接打开编辑
    if (window.cloudDocs && res.data) await window.cloudDocs.open(String(res.data.id))
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** 设置可见班级：Electron 禁用 window.prompt，改用 el-dialog 多选。 */
const aclDialogVisible = ref(false)
const aclTarget = ref<SimpleItem | null>(null)
const aclClasses = ref<SimpleItem[]>([])
const aclSelected = ref<number[]>([])

const configureAcl = async (courseId: number, material: SimpleItem): Promise<void> => {
  try {
    const cur = await window.auth.request<number[]>({
      url: '/document/handout/classes',
      params: { documentId: material.id }
    })
    if (!cur.ok) throw new Error(cur.error ?? `HTTP ${cur.status}`)
    const classes = await window.auth.request<SimpleItem[]>({
      url: '/teaching/class/simple-list',
      params: { courseId }
    })
    if (!classes.ok) throw new Error(classes.error ?? `HTTP ${classes.status}`)
    aclTarget.value = material
    aclClasses.value = classes.data ?? []
    aclSelected.value = [...(cur.data ?? [])]
    aclDialogVisible.value = true
  } catch (e) {
    error.value = (e as Error).message
  }
}

const confirmAcl = async (): Promise<void> => {
  const target = aclTarget.value
  if (!target) return
  aclDialogVisible.value = false
  try {
    // 纯数组：IPC structured clone 不接收 reactive Proxy。
    const classIds = [...aclSelected.value]
    const res = await window.auth.request<boolean>({
      url: '/document/handout/classes',
      method: 'PUT',
      data: { documentId: target.id, classIds }
    })
    if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
    error.value = ''
  } catch (e) {
    error.value = (e as Error).message
  }
}

watch([loggedIn, profileKey, isStudent], ([value]) => {
  if (value) void loadAll()
  else {
    courses.value = []
    releases.value = []
    localProjects.value = []
    error.value = ''
  }
})

onMounted(() => {
  if (loggedIn.value) void loadAll()
})
</script>

<style scoped>
.teaching-tree {
  font-size: 12px;
  color: var(--editorColor, #333);
  user-select: none;
  /* 与 files/toc 同构：面板定高，头部固定，内容区自己滚动。 */
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.teaching-tree-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.teaching-tree-title {
  flex: none;
  padding: 4px 10px 8px;
  color: var(--editorColor50, #888);
  font-size: 11px;
}

.teaching-tree-hint {
  padding: 6px 10px;
  color: var(--editorColor50, #888);
}

.teaching-tree-hint.error {
  color: #a32d2d;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.course-row,
.group-row,
.material-row {
  display: flex;
  align-items: center;
  height: 26px;
  padding-right: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.course-row {
  padding-left: 10px;
  cursor: pointer;
}

.course-row:hover,
.material-row:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.chevron {
  width: 14px;
  flex: none;
  color: var(--editorColor50, #888);
}

.group-row {
  padding-left: 28px;
  color: var(--editorColor50, #888);
}

.group-row.loading,
.group-row.muted {
  padding-left: 40px;
}

.material-row {
  padding-left: 42px;
  cursor: pointer;
}

.material-row.active {
  background: #faeeda;
  color: #854f0b;
  border-radius: 4px;
}

.material-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.course-add,
.material-acl {
  flex: none;
  border: 0;
  background: transparent;
  color: var(--editorColor50, #888);
  cursor: pointer;
  padding: 0 4px;
  font-size: 12px;
  line-height: 1;
}

.course-add {
  margin-left: auto;
}

.course-add:hover,
.material-acl:hover {
  color: var(--editorColor, #333);
}

.local-projects {
  margin-top: 8px;
  border-top: 1px solid var(--wenlan-border, #d4d4d4);
  padding-top: 4px;
}

.local-unbound {
  color: #b26a00;
  font-size: 11px;
}

.acl-dialog-label {
  margin-bottom: 8px;
  color: var(--editorColor, #333);
}
</style>
