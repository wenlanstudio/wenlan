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
                {{ material.name }}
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

const loadTeacher = async (): Promise<void> => {
  const res = await window.auth.request<SimpleItem[]>({
    url: '/teaching/course/simple-list'
  })
  if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
  // 展示序 = 名称自然序（与文件树 #27 同口径）。
  courses.value = [...(res.data ?? [])].sort((a, b) => naturalCompare(a.name, b.name))
}

const loadStudent = async (): Promise<void> => {
  const res = await window.auth.request<StudentRelease[]>({
    url: '/teaching/student/releases'
  })
  if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
  releases.value = res.data ?? []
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
  const inFlight = materialLoads.get(courseId)
  if (inFlight) return inFlight
  const task = (async () => {
    try {
      const res = await window.auth.request<SimpleItem[]>({
        url: '/teaching/material/simple-list',
        params: { courseId }
      })
      if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
      materials[courseId] = [...(res.data ?? [])].sort((a, b) =>
        naturalCompare(a.name, b.name)
      )
      if (!silent) error.value = ''
    } catch (e) {
      // 静默刷新失败保留旧列表；首次加载失败才提示，并终止「…」态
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
      const res = await window.auth.request<StudentRelease[]>({
        url: '/teaching/student/releases'
      })
      if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
      // 只替换 releases，不动 expanded；失败时旧列表原样保留
      releases.value = res.data ?? []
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

const openPublish = (courseId: number, material: SimpleItem): void => {
  teachingStore.openPublish({
    materialId: material.id,
    materialName: material.name,
    courseId
  })
}

const openStudent = async (release: StudentRelease): Promise<void> => {
  error.value = await teachingStore.openStudentRelease(release)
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

.local-projects {
  margin-top: 8px;
  border-top: 1px solid var(--wenlan-border, #d4d4d4);
  padding-top: 4px;
}

.local-unbound {
  color: #b26a00;
  font-size: 11px;
}
</style>
