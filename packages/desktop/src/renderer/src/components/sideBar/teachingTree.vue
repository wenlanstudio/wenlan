<template>
  <div class="teaching-tree">
    <div class="teaching-tree-title">
      {{ isStudent ? t('teaching.myCourses') : t('teaching.workspace') }}
    </div>

    <!-- ADR-24 此刻有课：课表自动开房命中态（含下课）/ multi·no_release 降级提示。 -->
    <div
      v-if="loggedIn && liveCard"
      class="live-card"
    >
      <div class="live-card-head">
        <span class="live-dot" />
        <span class="live-title">{{ liveCard.title }}</span>
      </div>
      <div class="live-card-body">
        {{ liveCard.courseName }}<template v-if="liveCard.className">
          · {{ liveCard.className }}
        </template><template v-if="liveCard.location">
          · {{ liveCard.location }}
        </template>
      </div>
      <button
        v-if="liveCard.live"
        class="live-card-end"
        @click="endLive"
      >
        下课
      </button>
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
            <template
              v-for="pg in PURPOSE_GROUPS"
              :key="pg.purpose"
            >
              <div class="group-row">
                {{ t(pg.label) }}
              </div>
              <div
                v-if="itemsOf(group, pg.purpose).length === 0"
                class="group-row loading"
              >
                {{ t('teaching.emptyMaterial') }}
              </div>
              <div
                v-for="release in itemsOf(group, pg.purpose)"
                :key="release.releaseId"
                class="material-row"
                :class="{
                  active:
                    openedRelease?.releaseId === release.releaseId ||
                    openedLab?.releaseId === release.releaseId
                }"
                :title="release.materialName"
                @click="openStudent(release)"
              >
                {{ release.materialName }}
              </div>
            </template>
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
 * - 学生：我的课程 → 讲义（资料查阅）/ 作业与实验（student/releases），
 *   点击拉服务端派生的学生版 md，作为只读文档开进同一套编辑器壳。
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
  /** 词表 v2 用途桶：1 讲义 / 2 实验 / 6 实训 / 3 作业 / 5 考试（D13）。 */
  byPurpose: Record<number, StudentRelease[]>
}

/** 五组固定顺序 = 词表序（D13：讲义/实验/实训/作业/考试，目录与菜单同构 D14）。 */
const PURPOSE_GROUPS: Array<{ purpose: number; label: string }> = [
  { purpose: 1, label: 'teaching.groupLecture' },
  { purpose: 2, label: 'teaching.groupExperiment' },
  { purpose: 6, label: 'teaching.groupTraining' },
  { purpose: 3, label: 'teaching.groupHomework' },
  { purpose: 5, label: 'teaching.groupExam' }
]

const itemsOf = (group: StudentGroup, purpose: number): StudentRelease[] =>
  group.byPurpose[purpose] ?? []

const auth = useAuthStore()
const teachingStore = useTeachingStore()
const { state, isStudent } = storeToRefs(auth)
const { openedRelease, openedLab, classroom } = storeToRefs(teachingStore)
const loggedIn = computed(() => state.value.loggedIn)
/** 身份切换时 loggedIn 不变，但本地课程工程列表要按新身份重拉。 */
const profileKey = computed(() => state.value.profileKey ?? null)

/** ADR-24 此刻有课：hit 态（含下课）或 multi/no_release 降级提示。 */
const liveCard = computed(() => {
  const room = classroom.value
  if (room.sessionId != null && room.role === 'host' && room.auto) {
    return {
      live: true,
      title: t('teaching.liveNow'),
      courseName: room.auto.courseName,
      className: room.className,
      location: room.auto.location
    }
  }
  if (room.autoNotice) {
    return { live: false, title: t('teaching.liveNotice'), courseName: room.autoNotice, className: '', location: '' }
  }
  return null
})
const endLive = (): void => {
  void teachingStore.endClassroom()
}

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
        byPurpose: {}
      }
      groups.set(release.courseId, group)
    }
    const bucket = group.byPurpose[release.purpose] ?? []
    bucket.push(release)
    group.byPurpose[release.purpose] = bucket
  }
  // 展示序 = 名称自然序（与文件树 #27 同口径）：服务端返回序不承担展示职责。
  const out = [...groups.values()]
  for (const group of out) {
    for (const bucket of Object.values(group.byPurpose)) {
      bucket.sort((a, b) => naturalCompare(a.materialName, b.materialName))
    }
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
  // E4：实验类（purpose≥2）走副本落盘 + 教学面板链路（内部为讲义回退旧链）。
  error.value = await teachingStore.openLabRelease(release)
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

/* ADR-24 此刻有课卡 */
.live-card {
  flex: none;
  margin: 4px 8px 8px;
  padding: 8px 10px;
  border: 1px solid var(--wenlan-border, #d4d4d4);
  border-radius: 8px;
  background: var(--wenlan-live-bg, #f0faf4);
  font-size: 12px;
  line-height: 1.5;
}
.live-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}
.live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #2e9e5b;
  animation: live-pulse 1.6s ease-in-out infinite;
}
@keyframes live-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
.live-title {
  font-weight: 600;
}
.live-card-body {
  opacity: 0.8;
  word-break: break-all;
}
.live-card-end {
  margin-top: 6px;
  padding: 2px 10px;
  border: 1px solid #d0442f;
  border-radius: 6px;
  background: transparent;
  color: #d0442f;
  font-size: 12px;
  cursor: pointer;
}
.live-card-end:hover {
  background: #d0442f;
  color: #fff;
}
</style>
