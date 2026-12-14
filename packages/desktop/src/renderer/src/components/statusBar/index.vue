<template>
  <div class="status-bar">
    <!-- 工程身份徽标：打开文件夹即有工程；课程工程与规范版本从 manifest 派生。
         未建档（无 manifest）时点击=就地成为工程并按 §5 确认规范；已有身份点击=刷新。
         窄窗缩成图标（课程=书本 / 普通=文件夹 / 未建档=空心），tooltip 带全文。 -->
    <button
      v-if="projectBadge && !isWindowFullScreen && !presentExclusive"
      class="status-project"
      :class="{ 'icon-only': narrow }"
      :title="`${projectBadge} · ${projectBadgeTitle}`"
      @click="onProjectBadgeClick"
    >
      <template v-if="narrow">
        <svg
          v-if="projectInfo?.isCourse"
          viewBox="0 0 24 24"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
          <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
        </svg>
        <svg
          v-else
          viewBox="0 0 24 24"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
      </template>
      <template v-else>
        {{ projectBadge }}
      </template>
    </button>
    <!-- 教育版叠加指示：发布成功后显示锚定的版本与发布班数，可点开重新发布。
         未登录不显示（N1）：本地元数据还在，但登出的实例表面不留教学概念。
         窄窗收进右侧「⋯」溢出菜单。 -->
    <button
      v-if="lastPublish && canTeach && !isWindowFullScreen && !presentExclusive && !narrow"
      class="status-teaching"
      :title="t('teaching.publish')"
      @click="teachingStore.openPublish()"
    >
      v{{ lastPublish.versionNo }} {{ t('teaching.statusPublished') }} · {{ lastPublish.releaseCount }} {{ t('teaching.statusClass') }}
    </button>
    <!-- 教师端课堂入口（叠加态，不占新面板）：未开课时列出可开班的发布物，
         开课后显示页号与在线人数，并提供结束课堂 / 跟随锁。 -->
    <el-dropdown
      v-if="canTeach && !isWindowFullScreen && !presentExclusive"
      class="classroom-entry"
      trigger="click"
      @command="onClassroomCommand"
    >
      <button
        class="status-teaching classroom"
        :class="{ live: classroomActive, compact: narrow && !classroomActive }"
        :title="classroom.error || t('teaching.classroomHint')"
      >
        <template v-if="classroomActive">
          ● {{ t('teaching.classroomLive') }} {{ classroom.className }} · {{ t('teaching.classroomPage', { page: classroom.page ?? 1 }) }}
          <template v-if="classroom.online">
            · {{ classroom.online }}
          </template>
        </template>
        <template v-else-if="narrow">
          ▶
        </template>
        <template v-else>
          {{ t('teaching.classroomStart') }} ▾
        </template>
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <template v-if="classroomActive">
            <el-dropdown-item command="quiz">
              {{ t('teaching.quizMenu') }}
            </el-dropdown-item>
            <el-dropdown-item command="lock">
              {{ classroom.followLocked ? t('teaching.classroomUnlock') : t('teaching.classroomLock') }}
            </el-dropdown-item>
            <el-dropdown-item
              command="end"
              divided
            >
              {{ t('teaching.classroomEnd') }}
            </el-dropdown-item>
          </template>
          <template v-else-if="releases.length">
            <el-dropdown-item
              v-for="rel in releases"
              :key="rel.releaseId"
              :command="`start:${rel.releaseId}`"
            >
              {{ rel.className }}
            </el-dropdown-item>
          </template>
          <el-dropdown-item
            v-else
            disabled
          >
            {{ t('teaching.classroomNoRelease') }}
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <!-- 学生端：课程文档副本（E4 起可写）的来源与课堂跟随状态。不提供发布动作；
         课堂进行中时可点进入放映跟随（「映」叶全屏，Esc 退回），不在课堂里则只是
         一条静态指示。 -->
    <button
      v-else-if="isStudent && openedRelease && authState.loggedIn && !isWindowFullScreen && !presentExclusive"
      class="status-teaching readonly"
      :class="{ followable: classroom.connected }"
      :title="classroom.error || t('teaching.writableCopy')"
      @click="followClassroom"
    >
      {{ openedRelease.materialName }} · {{ t('teaching.writableCopy') }} · {{ t('teaching.synced') }}
      <template v-if="classroom.connected">
        · {{ t('teaching.classroomFollowing') }} · {{ t('teaching.classroomPage', { page: classroom.page ?? 1 }) }}
      </template>
      <template v-else>
        · {{ t('teaching.classroomWaiting') }}
      </template>
    </button>
    <!-- 学生端课堂题入口：只读讲义里的题目卡是引用块、点不了，
         独立浮层承载作答与揭晓结果；不抢占上面的放映跟随入口。 -->
    <button
      v-if="studentQuizAvailable && !isWindowFullScreen && !presentExclusive"
      class="status-teaching quiz-entry"
      @click="teachingStore.openStudentQuiz()"
    >
      ● {{ studentQuizResultReady ? t('teaching.studentQuizResultEntry') : t('teaching.studentQuizEntry') }}
    </button>
    <!-- 文档级指示器：放映/全屏时整组隐藏；「映」激活时只留换叶入口。 -->
    <div
      v-if="!isWindowFullScreen && !presentExclusive"
      class="status-right"
    >
      <el-dropdown
        v-if="narrow"
        class="overflow-entry"
        trigger="click"
        @command="onOverflowCommand"
      >
        <button
          class="read-only-btn overflow-btn"
          :title="t('view.more')"
        >
          ⋯
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="readonly">
              {{ isStudent ? t('teaching.readOnlyProjection') : readOnly ? t('view.readOnlyLocked') : t('view.readOnlyUnlocked') }}
            </el-dropdown-item>
            <el-dropdown-item
              disabled
            >
              {{ t('view.wordCount') }} {{ wordCount ?? '—' }}
            </el-dropdown-item>
            <el-dropdown-item
              v-if="cursorPositionText"
              disabled
            >
              {{ cursorPositionText }}
            </el-dropdown-item>
            <el-dropdown-item
              v-if="lastPublish && canTeach"
              command="republish"
              divided
            >
              {{ t('teaching.publish') }} · v{{ lastPublish.versionNo }} · {{ lastPublish.releaseCount }} {{ t('teaching.statusClass') }}
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <div
        v-if="showCursorPosition && !presentActive && !narrow"
        class="cursor-position"
        :title="t('view.cursorPosition')"
      >
        {{ cursorPositionText }}
      </div>
      <ViewSwitcher />
      <div
        v-if="!presentActive"
        class="dock-divider"
      />
      <button
        v-if="!presentActive && !narrow"
        class="read-only-btn"
        :class="{ locked: readOnly }"
        :title="isStudent ? t('teaching.readOnlyProjection') : readOnly ? t('view.readOnlyLocked') : t('view.readOnlyUnlocked')"
        :disabled="isStudent"
        @click="toggleReadOnly"
      >
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <template v-if="readOnly">
            <rect
              x="3"
              y="11"
              width="18"
              height="11"
              rx="2"
            />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </template>
          <template v-else>
            <rect
              x="3"
              y="11"
              width="18"
              height="11"
              rx="2"
            />
            <path d="M7 11V7a5 5 0 0 1 10 0" />
          </template>
        </svg>
      </button>
      <WordCount
        v-if="!presentActive && !narrow"
        :word-count="wordCount"
        :selection-word-count="selectionWordCount"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { ElMessage } from 'element-plus'
import { t } from '@/i18n'
import bus from '@/bus'
import { isBrowserHost } from '@/util'
import { useEditorStore } from '@/store/editor'
import { useEditorViewStore } from '@/store/editorView'
import { useTeachingStore } from '@/store/teaching'
import { useAuthStore } from '@/store/auth'
import { useProjectStore } from '@/store/project'
import { useLayoutStore } from '@/store/layout'
import ViewSwitcher from '@/components/viewSwitcher/index.vue'
import WordCount from '@/components/wordCount/index.vue'

/**
 * 底部状态栏（JetBrains 式）：窗口最底一行，挂在 .main-col（侧栏右侧那一列），
 * 天然只占侧栏右侧的宽度，不横贯全宽。从不参与编辑区布局竞争。
 *
 * 左段原侧栏开关（status-btn）已移除，入口挪进菜单栏汉堡 / View 菜单；右段放
 * 「文档级指示器」：光标位置、视图切换（表/图/码/本）、读写锁、字数——从右往左
 * 逐级细化，右侧三组位置固定。状态栏本身不随工具窗口开合移动。
 *
 * 窄窗（<900px）收纳（2026-12-05 用户裁决）：按钮一律 nowrap 杜绝逐字竖排；
 * 字数/行列号/只读锁/已发布 收进右侧「⋯」溢出菜单，工程徽标与未开课的课堂
 * 入口缩成图标（tooltip 全文），视图刻度是核心导航永远保留。
 */

const editorStore = useEditorStore()
const editorViewStore = useEditorViewStore()
const teachingStore = useTeachingStore()
const { lastPublish, openedRelease, classroom, race, studentQuiz } = storeToRefs(teachingStore)
const { state: authState, isStudent } = storeToRefs(useAuthStore())

const { currentFile, selectionWordCount, readOnly } = storeToRefs(editorStore)
const { isWindowFullScreen, leafSelection, presentExclusive } = storeToRefs(editorViewStore)
const projectStore = useProjectStore()
const { projectInfo } = storeToRefs(projectStore)
const layoutStore = useLayoutStore()

/** 浏览器版宿主：状态栏不出现教学与课堂入口（那些能力都在本地版）。 */
const browserHost = isBrowserHost

// 窄窗收纳阈值：低于 900px 次要素进「⋯」溢出菜单（见模板）。
const narrow = computed(() => layoutStore.windowWidth < 900)

const refreshProjectInfo = (): void => {
  void projectStore.REFRESH_PROJECT_INFO()
}
// 徽标点击：未建档的普通工程就地建档（打开即工程，身份文件懒生成；§6）。
// 已有身份（generic/course）只刷新——教学窗由 main 拒并以 message 提示。
const onProjectBadgeClick = async(): Promise<void> => {
  const dir = projectStore.GET_ROOT_DIRECTORY()
  if (projectInfo.value && !projectInfo.value.manifest && dir && window.project) {
    try {
      const res = await window.project.becomeProject(dir)
      if (res.message) ElMessage.warning(res.message)
      else ElMessage.success(t('project.becameProject'))
    } catch {
      ElMessage.warning(t('project.becomeFailed'))
    }
  }
  refreshProjectInfo()
}
const projectBadge = computed(() => {
  const info = projectInfo.value
  if (!info || !projectStore.projectTree) return ''
  const kind = info.isCourse ? t('project.courseBadge') : t('project.genericBadge')
  const spec = info.specTemplate
    ? info.specOutdated
      ? ` · ${t('project.outdated')}`
      : ` · ${t('project.specVersion', { version: info.specTemplate })}`
    : ` · ${t('project.noSpec')}`
  return `[${kind}] ${info.name}${spec}`
})
const projectBadgeTitle = computed(() => projectInfo.value?.root || '')

const wordCount = computed(() => currentFile.value?.wordCount)

// —— 教师端课堂入口 ——
// 能开班的发布物挂在当前文档的本地元数据上（发布时记下 releaseId + 班名）。
// 这里只读不写：开班由 store 走 main 的 ws 通道，状态栏不持有连接。
const releases = computed(() => {
  const path = currentFile.value?.pathname
  return path ? teachingStore.releasesFor(path) : []
})
const classroomActive = computed(
  () => classroom.value.role === 'host' && classroom.value.sessionId != null
)
// 未登录、常规身份（tenant=2）或学生态不出现课堂入口（N1：通用实例表面零教学概念）。
// 浏览器版同样不出现：课堂与发布都在本地版，云文档面板不承载教学概念。
const canTeach = computed(
  () =>
    authState.value.loggedIn &&
    authState.value.tenantId != null &&
    authState.value.tenantId !== 2 &&
    !isStudent.value &&
    !browserHost
)
// 学生端课堂题入口：发题中可作答，揭晓/作废后可看结果。
const studentQuizAvailable = computed(
  () =>
    isStudent.value &&
    (!!classroom.value.question || !!race.value.reveal || studentQuiz.value.voided)
)
const studentQuizResultReady = computed(
  () => !!race.value.reveal || studentQuiz.value.voided
)

const onClassroomCommand = (command: string): void => {
  if (command === 'end') {
    void teachingStore.endClassroom()
    return
  }
  if (command === 'lock') {
    teachingStore.setFollowLocked(!classroom.value.followLocked)
    return
  }
  if (command === 'quiz') {
    const error = teachingStore.openQuizConsole()
    if (error) ElMessage.warning(error)
    return
  }
  if (!command.startsWith('start:')) return
  const releaseId = Number(command.slice('start:'.length))
  const target = releases.value.find((item) => item.releaseId === releaseId)
  if (!target) return
  void teachingStore.startClassroom(target).then((error) => {
    if (error) ElMessage.error(`${t('teaching.errorPrefix')}：${error}`)
  })
}

// 溢出菜单：窄窗时收纳只读锁/重新发布（字数与行列号是只读展示项）。
const onOverflowCommand = (command: string): void => {
  if (command === 'readonly') toggleReadOnly()
  else if (command === 'republish') teachingStore.openPublish()
}

// 光标位置（line:column）——编辑视图可见时才显示
const cursorPosition = ref<{ line: number; ch: number } | null>(null)
const showCursorPosition = computed(
  () => currentFile.value?.markdown !== undefined && editorViewStore.isEditorVisible
)
const cursorPositionText = computed(() => {
  const pos = cursorPosition.value
  return pos ? `${pos.line}:${pos.ch}` : ''
})

const onCursorPosition = (payload: unknown): void => {
  const p = payload as { line: number; ch: number } | undefined
  if (p && typeof p.line === 'number' && typeof p.ch === 'number') {
    cursorPosition.value = p
  }
}

bus.on('cursor-position', onCursorPosition)
onBeforeUnmount(() => bus.off('cursor-position', onCursorPosition))

// 放映/全屏下只保留换叶入口：编辑姿态控件（光标/读写锁/字数）隐藏
const presentActive = computed(() => leafSelection.value.includes('present'))

const toggleReadOnly = (): void => {
  // 学生端只读投影由教学树打开讲义时置位，不允许在界面上解锁。
  if (isStudent.value) return
  editorStore.TOGGLE_READ_ONLY()
}

/** 学生端：课堂进行中时进入「映」叶全屏跟随（Esc 退回）。
 *  不在课堂里（没进行中的会话）就什么都不做——读讲义不被打断。 */
const followClassroom = (): void => {
  if (!isStudent.value || !classroom.value.connected) return
  editorViewStore.enterPresentImmersive()
}
</script>

<style scoped>
.status-bar {
  flex: none;
  height: var(--statusBarHeight);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 0 6px;
  border-top: 1px solid var(--editorColor10);
  background: var(--editorBgColor);
  color: var(--editorColor60);
  font-size: 11px;
  user-select: none;
}

.status-project {
  margin-right: 8px;
  padding: 2px 8px;
  border: 1px solid var(--wenlan-border, #d4d4d4);
  border-radius: 4px;
  background: var(--wenlan-panel-bg, transparent);
  color: var(--editorColor60);
  cursor: pointer;
  font-size: 11px;
  max-width: 40vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-teaching {
  margin-right: auto;
  padding: 2px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #854f0b;
  cursor: pointer;
  font-size: 11px;
  /* 窄窗绝不逐字竖排：文本恒单行，超长靠省略（窄窗时多数按钮直接图标化）。 */
  white-space: nowrap;
  flex-shrink: 0;
}

.status-teaching.classroom {
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.status-teaching.classroom.compact {
  width: 24px;
  padding: 2px 4px;
  text-align: center;
}

.status-teaching:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

/* 窄窗下工程徽标的纯图标形态。 */
.status-project.icon-only {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  padding: 2px 4px;
  max-width: none;
}

.overflow-btn {
  font-size: 13px;
  letter-spacing: 2px;
  padding-left: 4px;
  padding-right: 4px;
}

.status-teaching.readonly {
  cursor: default;
}

.status-teaching.readonly:hover {
  background: transparent;
}

/* 课堂进行中：指示变成「进入放映跟随」的入口，恢复可点态。 */
.status-teaching.readonly.followable {
  cursor: pointer;
}

.status-teaching.readonly.followable:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

/* 教师端课堂入口：el-dropdown 会包一层 div，压平以免状态栏多出一行高度。 */
.classroom-entry {
  display: inline-flex;
  align-items: center;
  line-height: 1;
}

.status-teaching.classroom {
  border: none;
  background: transparent;
  font: inherit;
  color: inherit;
  padding: 0 6px;
  cursor: pointer;
}

.status-teaching.classroom.live {
  color: var(--editorColor);
  font-weight: 600;
}

.status-teaching.classroom:hover {
  background: var(--sideBarItemHoverBg, rgba(0, 0, 0, 0.05));
}

.read-only-btn:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}

.status-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cursor-position {
  color: var(--editorColor40);
  font-variant-numeric: tabular-nums;
}

.dock-divider {
  width: 1px;
  height: 14px;
  background: var(--editorColor10);
}

.read-only-btn {
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--editorColor40);
  cursor: pointer;
  transition:
    color 0.2s ease,
    background 0.2s ease;
}

.read-only-btn:hover {
  color: var(--editorColor80);
  background: var(--editorColor04);
}

.read-only-btn.locked {
  color: var(--editorColor);
  background: var(--editorColor10);
}
</style>
