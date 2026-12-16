<template>
  <el-dialog
    :model-value="publishVisible"
    width="520px"
    append-to-body
    :title="t('teaching.publishTitle')"
    :close-on-click-modal="false"
    @update:model-value="onVisibleChange"
    @open="onOpen"
  >
    <div
      v-if="published"
      class="publish-done"
    >
      <div
        class="done-emblem"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 56 56"
          width="56"
          height="56"
        >
          <circle
            cx="28"
            cy="28"
            r="27"
            class="done-emblem-halo"
          />
          <circle
            cx="28"
            cy="28"
            r="21"
            class="done-emblem-disc"
          />
          <path
            d="M18 28.5 L25 35.5 L38 21.5"
            class="done-emblem-tick"
          />
        </svg>
      </div>
      <div class="done-title">
        {{ t('teaching.success') }}
      </div>
      <dl class="done-meta">
        <dt>{{ t('teaching.material') }}</dt>
        <dd>{{ published.materialName }}</dd>
        <dt>{{ t('teaching.course') }}</dt>
        <dd>{{ published.courseName }}</dd>
        <dt>{{ t('teaching.version') }}</dt>
        <dd>v{{ published.versionNo }}</dd>
        <dt>{{ t('teaching.clazz') }}</dt>
        <dd>{{ published.classes.join('、') }}</dd>
      </dl>
    </div>
    <div v-else-if="blockReason">
      {{ blockReason }}
    </div>
    <div
      v-else
      class="publish-form"
    >
      <div
        v-if="isBatch"
        class="form-row batch-targets"
      >
        <span class="form-label">{{ t('teaching.material') }}</span>
        <div class="form-value batch-target-list">
          <div class="batch-target-head">
            {{ targets.length }} {{ t('teaching.material') }}
          </div>
          <ol class="batch-target-items">
            <li
              v-for="item in targets"
              :key="item.pathname"
              :title="item.pathname"
            >
              <span class="batch-target-name">{{ item.name }}</span>
              <span
                v-if="!item.saved"
                class="batch-target-dirty"
                :title="t('teaching.unsaved')"
              >●</span>
            </li>
          </ol>
        </div>
      </div>

      <div
        v-if="!isBatch"
        class="form-row"
      >
        <span class="form-label">{{ t('teaching.material') }}</span>
        <el-radio-group v-model="form.mode">
          <el-radio label="existing">
            {{ t('teaching.existingMaterial') }}
          </el-radio>
          <el-radio label="new">
            {{ t('teaching.newMaterial') }}
          </el-radio>
        </el-radio-group>
      </div>

      <div class="form-row">
        <span class="form-label">{{ t('teaching.course') }}</span>
        <div
          class="form-value"
          :title="resolvedCourseName"
        >
          {{ resolvedCourseName }}
        </div>
      </div>

      <div
        v-if="form.mode === 'existing' && !isBatch"
        class="form-row"
      >
        <span class="form-label">{{ t('teaching.material') }}</span>
        <el-select
          v-model="form.materialId"
          :placeholder="t('teaching.material')"
          @change="onMaterialChange"
        >
          <el-option
            v-for="item in materials"
            :key="item.id"
            :label="item.name"
            :value="item.id"
          />
        </el-select>
      </div>

      <div class="form-row">
        <span class="form-label">{{ t('teaching.clazz') }}</span>
        <el-select
          v-model="form.classIds"
          multiple
          :placeholder="t('teaching.clazz')"
        >
          <el-option
            v-for="item in classes"
            :key="item.id"
            :label="item.name"
            :value="item.id"
          />
        </el-select>
      </div>

      <div
        v-if="step"
        class="publish-step"
      >
        {{ step }}
      </div>
      <div
        v-if="error"
        class="publish-error"
      >
        {{ error }}
      </div>
    </div>

    <template #footer>
      <template v-if="published">
        <el-button
          type="primary"
          @click="teachingStore.closePublish()"
        >
          {{ t('common.ok') }}
        </el-button>
      </template>
      <template v-else>
        <el-button @click="teachingStore.closePublish()">
          {{ t('common.cancel') }}
        </el-button>
        <el-button
          type="primary"
          :disabled="!canSubmit || publishing"
          :loading="publishing"
          @click="publish"
        >
          {{ t('teaching.publishButton') }}
        </el-button>
      </template>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
/**
 * 发布对话框（2026-12-14 简化：第一步文枢只做师生资料中转）。
 *
 * 用户可见字段只剩讲义 / 课程 / 班级：
 * - 讲义名取当前文档文件名（不手填）；用途固定「资料查阅」(1)；
 *   版本不显示，沿用「内容未变复用、变了新建」的自动行为。
 * - 课程不再手填：课程名 = 用户打开的工程文件夹名（用户裁决），
 *   发布时按同名去 /teaching/course/simple-list 匹配 courseId；
 *   找不到同名课程就拦住发布并提示，绝不落到别的课程上。
 * - purpose=1 使后端走零引擎直发链（无 parse/derive），投影引擎不在发布链上。
 *
 * 保留的设计约束：
 * - 所有 admin-api 请求经 window.auth.request（token 只活 main）；
 * - 服务端 update-content 不比对内容：客户端用内容指纹复用 versionId；
 * - 一次 release/create 一个班，多班循环但共用同一个 versionId。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/auth'
import { useEditorStore } from '@/store/editor'
import { useProjectStore } from '@/store/project'
import {
  hashContent,
  useTeachingStore,
  type ReleaseRef,
  type SavedPublishMeta
} from '@/store/teaching'

interface SimpleItem {
  id: number
  name: string
}

interface VersionItem {
  id: number
  versionNo: number
}

/** 一个待发布目标：路径 + 已加载内容；右键命中的文件未必是当前打开的那份。 */
interface PublishTarget {
  pathname: string
  name: string
  content: string
  saved: boolean
}

/** 发布成功页展示的本次发布摘要。 */
interface PublishResult {
  materialName: string
  courseName: string
  versionNo: number
  classes: string[]
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

const auth = useAuthStore()
const editorStore = useEditorStore()
const projectStore = useProjectStore()
const teachingStore = useTeachingStore()
const { state } = storeToRefs(auth)
const { currentFile } = storeToRefs(editorStore)
const { publishVisible, prefill } = storeToRefs(teachingStore)

const form = reactive({
  mode: 'existing' as 'existing' | 'new',
  materialId: null as number | null,
  courseId: null as number | null,
  classIds: [] as number[],
  purpose: 1,
  versionMode: 'auto' as 'auto' | 'new' | 'reuse'
})

const courses = ref<SimpleItem[]>([])
const classes = ref<SimpleItem[]>([])
const materials = ref<SimpleItem[]>([])
const publishing = ref(false)
const step = ref('')
const error = ref('')
const published = ref<PublishResult | null>(null)
const targets = ref<PublishTarget[]>([])
const targetsLoading = ref(false)
const isBatch = computed(() => targets.value.length > 1)

// 发布目标由调用方（右键命中 / 侧栏多选 / 当前文件）决定，不再硬绑 currentFile。
const pathname = computed(() => targets.value[0]?.pathname ?? '')
// 讲义名称直接取当前文档文件名（去扩展名），不让用户填写。
const fileName = computed(() =>
  pathname.value ? window.path.basename(pathname.value).replace(/\.[^.]+$/, '') : ''
)
// 课程名 = 工程文件夹名（不再由老师填写）。单文档 / 教学树入口没有工程根时，
// 沿用调用方预填的 courseId，但下拉依然不出现。
const folderCourseName = computed(() =>
  projectStore.IS_WORKSPACE_ROOT() ? window.path.basename(projectStore.GET_ROOT_DIRECTORY()) : ''
)
const resolvedCourseName = computed(
  () =>
    folderCourseName.value ||
    courses.value.find((item) => item.id === form.courseId)?.name ||
    ''
)
const meta = computed<SavedPublishMeta | null>(() =>
  pathname.value ? teachingStore.metaFor(pathname.value) : null
)
const blockReason = computed(() => {
  if (!state.value.loggedIn) return t('teaching.notLoggedIn')
  if (targetsLoading.value) return '…'
  if (targets.value.length === 0) return t('teaching.noDocument')
  if (targets.value.some((item) => !item.saved)) return t('teaching.unsaved')
  return ''
})

const canSubmit = computed(() => {
  if (blockReason.value || publishing.value) return false
  if (!form.courseId || form.classIds.length === 0) return false
  // 批量按文件名匹配/新建讲义，不需要表单里的单项讲义选择。
  if (isBatch.value) return true
  if (form.mode === 'new') return !!fileName.value
  return !!form.materialId
})

const request = async <T,>(
  url: string,
  options: { method?: Method; data?: unknown; params?: Record<string, string | number> } = {}
): Promise<T> => {
  const res = await window.auth.request<T>({
    url,
    method: options.method ?? 'GET',
    data: options.data,
    params: options.params
  })
  if (!res.ok) throw new Error(res.error ?? `HTTP ${res.status}`)
  return res.data
}

/** 课程由文件夹名决定：同名匹配不到就拦住发布，绝不落到别的课程上。 */
const resolveCourse = (): void => {
  const name = folderCourseName.value.trim()
  if (!name) {
    // 教学树入口没有工程根：沿用调用方预填的课程，但界面同样不给改。
    form.courseId = prefill.value.courseId ?? meta.value?.courseId ?? null
    return
  }
  const matched = courses.value.find((item) => item.name.trim() === name)
  form.courseId = matched?.id ?? null
  if (!matched) {
    error.value = t('teaching.courseFolderMismatch', { name })
    return
  }
  // 文件夹指向的课程和本地 meta 不同：旧讲义 / 班级不能带过去。
  if (form.courseId !== meta.value?.courseId) {
    form.materialId = null
    form.classIds = []
  }
}

const loadCourses = async (): Promise<void> => {
  courses.value = await request<SimpleItem[]>('/teaching/course/simple-list')
  resolveCourse()
}

const loadClasses = async (courseId: number | null): Promise<void> => {
  classes.value = await request<SimpleItem[]>('/teaching/class/simple-list', {
    params: courseId ? { courseId } : {}
  })
}

const loadMaterials = async (courseId: number | null): Promise<void> => {
  materials.value = await request<SimpleItem[]>('/teaching/material/simple-list', {
    params: courseId ? { courseId } : {}
  })
}

const onMaterialChange = (): void => {
  // 版本下拉未做成显式选择：auto 模式从本地元数据复用，避免多余请求。
}

const resetForm = (): void => {
  form.mode = 'existing'
  form.materialId = prefill.value.materialId ?? meta.value?.materialId ?? null
  form.courseId = null
  form.classIds = meta.value?.classIds ? [...meta.value.classIds] : []
  // 第一步文枢只做资料中转：用途固定「资料查阅」(1)，后端据此走零引擎直发链。
  // 不沿用本地 meta 的旧 purpose，否则发过作业/考试的文档会带出考核用途又踩引擎。
  form.purpose = 1
  form.versionMode = 'auto'
  step.value = ''
  error.value = ''
  published.value = null
}

/**
 * 按 prefill 加载发布目标：已打开的 tab 用编辑器内存内容（保留未保存拦截），
 * 未打开的侧栏文件从磁盘读取。右键命中 / 多选都走这条路径。
 */
const loadTargets = async (): Promise<void> => {
  const requested = prefill.value.pathnames?.length
    ? prefill.value.pathnames
    : prefill.value.pathname
      ? [prefill.value.pathname]
      : currentFile.value?.pathname
        ? [currentFile.value.pathname]
        : []
  targetsLoading.value = true
  const loaded: PublishTarget[] = []
  for (const path of requested) {
    if (!/\.md$/i.test(path)) continue
    const tab = editorStore.tabs.find((item) =>
      window.fileUtils.isSamePathSync(item.pathname, path)
    )
    let text: string
    let saved = true
    if (tab) {
      text = tab.markdown ?? ''
      saved = tab.isSaved !== false
    } else {
      try {
        const buf = await window.fileUtils.readFile(path)
        text = buf instanceof Uint8Array ? new TextDecoder('utf-8').decode(buf) : String(buf)
      } catch {
        // 文件读不到就不作为目标，避免整批发布被一个坏路径拖死。
        continue
      }
    }
    loaded.push({
      pathname: path,
      name: window.path.basename(path).replace(/\.[^.]+$/, ''),
      content: text,
      saved
    })
  }
  targets.value = loaded
  targetsLoading.value = false
}

const onOpen = async (): Promise<void> => {
  await loadTargets()
  resetForm()
  if (!state.value.loggedIn) return
  void loadCourses()
    .then(() => {
      if (!form.courseId) return
      void loadClasses(form.courseId).catch((e: Error) => {
        error.value = e.message
      })
      void loadMaterials(form.courseId).catch((e: Error) => {
        error.value = e.message
      })
    })
    .catch((e: Error) => {
      error.value = e.message
    })
  if (pathname.value) teachingStore.restoreLast(pathname.value)
}

const onVisibleChange = (value: boolean): void => {
  if (!value) teachingStore.closePublish()
}

/** 发布失败但版本已创建时，记住 versionId 供下次复用（版本不可变、无害）。 */
const rememberFailedVersion = (
  target: PublishTarget,
  versionId: number,
  versionNo: number
): void => {
  if (!form.courseId) return
  teachingStore.remember(target.pathname, {
    materialId: form.materialId ?? 0,
    versionId,
    versionNo,
    releaseCount: 0,
    contentHash: hashContent(target.content),
    purpose: form.purpose,
    courseId: form.courseId,
    classIds: [...form.classIds]
  })
}

/**
 * 发布单个目标。单目标沿用表单里的「已有/新建讲义」选择；批量按文件名匹配
 * 服务端同名讲义，匹配不到才新建。每份各自做版本决策、写自己的本地元数据。
 */
const publishOne = async (
  target: PublishTarget
): Promise<{ summary: PublishResult | null; error: string }> => {
  const matchedId = isBatch.value
    ? materials.value.find((item) => item.name === target.name)?.id ?? null
    : form.materialId
  const mode = isBatch.value ? (matchedId ? 'existing' : 'new') : form.mode
  const localMeta = teachingStore.metaFor(target.pathname)
  const localHash = hashContent(target.content)
  const localReusable =
    mode === 'existing' && localMeta && localMeta.materialId === matchedId ? localMeta : null
  const localResolvedMode: 'new' | 'reuse' =
    mode === 'new'
      ? 'new'
      : form.versionMode === 'new'
        ? 'new'
        : form.versionMode === 'reuse' && localReusable
          ? 'reuse'
          : localReusable && localReusable.contentHash === localHash
            ? 'reuse'
            : 'new'

  const summary: PublishResult = {
    materialName: target.name,
    courseName: resolvedCourseName.value,
    versionNo: 0,
    classes: form.classIds.map(
      (id) => classes.value.find((item) => item.id === id)?.name ?? `#${id}`
    )
  }

  let createdVersionId: number | null = null
  let createdVersionNo = 0

  try {
    let materialId = matchedId
    let versionId: number
    let versionNo: number

    if (mode === 'new') {
      step.value = t('teaching.stepSaving')
      materialId = await request<number>('/teaching/material/create', {
        method: 'POST',
        data: { courseId: form.courseId, name: target.name, content: target.content }
      })
      // 讲义已在服务端落地：单目标立刻切到已有讲义，重试不会重复建。
      form.mode = 'existing'
      if (!isBatch.value) form.materialId = materialId
      void loadMaterials(form.courseId).catch(() => undefined)
      const detail = await request<{ currentVersionId: number; currentVersionNo: number }>(
        '/teaching/material/get',
        { params: { id: materialId as number } }
      )
      versionId = detail.currentVersionId
      versionNo = detail.currentVersionNo
      createdVersionId = versionId
      createdVersionNo = versionNo
    } else if (localResolvedMode === 'reuse' && localReusable) {
      versionId = localReusable.versionId
      versionNo = localReusable.versionNo
    } else {
      step.value = t('teaching.stepVersion')
      versionId = await request<number>('/teaching/material/update-content', {
        method: 'PUT',
        data: { id: materialId, content: target.content }
      })
      createdVersionId = versionId
      // update-content 只返回 versionId；版本号从倒序版本列表取首条。
      const versions = await request<VersionItem[]>('/teaching/material/version/list', {
        params: { materialId: materialId as number }
      })
      versionNo = versions[0]?.versionNo ?? (localMeta?.versionNo ?? 0) + 1
      createdVersionNo = versionNo
    }

    const createdReleases: ReleaseRef[] = []
    for (const classId of form.classIds) {
      step.value = t('teaching.stepRelease')
      const releaseId = await request<number>('/teaching/release/create', {
        method: 'POST',
        data: {
          materialId,
          materialVersionId: versionId,
          classId,
          purpose: form.purpose
        }
      })
      createdReleases.push({
        releaseId,
        classId,
        className: classes.value.find((item) => item.id === classId)?.name ?? `#${classId}`
      })
    }

    // 同一版本再发给别的班：「N 个班」按这一版累计（去重）。
    const last = localMeta
    const sameVersion = last && last.materialId === materialId && last.versionId === versionId
    const prior = sameVersion ? last.classIds : []
    const classIds = [...new Set([...prior, ...form.classIds])]
    const priorReleases = sameVersion ? last.releases ?? [] : []
    const releases: ReleaseRef[] = [
      ...createdReleases,
      ...priorReleases.filter((item) => !createdReleases.some((c) => c.classId === item.classId))
    ]
    teachingStore.remember(target.pathname, {
      materialId: materialId as number,
      versionId,
      versionNo,
      releaseCount: classIds.length,
      contentHash: localHash,
      purpose: form.purpose,
      courseId: form.courseId as number,
      classIds,
      releases
    })
    step.value = ''
    summary.versionNo = versionNo
    return { summary, error: '' }
  } catch (e) {
    step.value = ''
    const message = `${t('teaching.errorPrefix')}：${(e as Error).message}`
    if (createdVersionId) rememberFailedVersion(target, createdVersionId, createdVersionNo)
    return { summary: null, error: message }
  }
}

/** 表单只填一次；多目标逐份发布，部分失败不回滚已成功的讲义与发布物。 */
const publish = async (): Promise<void> => {
  if (!canSubmit.value || publishing.value) return
  publishing.value = true
  error.value = ''
  published.value = null

  const failures: string[] = []
  let lastSummary: PublishResult | null = null
  for (const target of targets.value) {
    const result = await publishOne(target)
    if (result.summary) lastSummary = result.summary
    else failures.push(`${target.name}：${result.error}`)
  }
  if (lastSummary) {
    if (isBatch.value) lastSummary.materialName = `${targets.value.length} · ${lastSummary.materialName}`
    published.value = lastSummary
  }
  if (failures.length) error.value = failures.join('\n')
  publishing.value = false
}

watch(pathname, (value) => {
  if (value) teachingStore.restoreLast(value)
})

// 登出即收起：未登录时不留任何教学界面（N1）。
watch(
  () => state.value.loggedIn,
  (loggedIn) => {
    if (!loggedIn) teachingStore.closePublish()
  }
)

onMounted(() => {
  if (pathname.value) teachingStore.restoreLast(pathname.value)
})
</script>

<style scoped>
.publish-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.form-label {
  width: 74px;
  flex: none;
  font-size: 12px;
  color: var(--editorColor60, #666);
}

.form-row :deep(.el-select) {
  flex: 1;
}

.form-value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  color: var(--editorColor, #333);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 批量目标：竖向列表，每项独立成行，长名省略但 title 可悬停看全路径 */
.batch-targets {
  align-items: flex-start;
}

.batch-targets .form-label {
  padding-top: 6px;
}

.batch-target-list {
  overflow: visible;
  white-space: normal;
}

.batch-target-head {
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--editorColor60, #666);
}

.batch-target-items {
  max-height: 168px;
  margin: 0;
  padding: 4px 6px 4px 26px;
  overflow-y: auto;
  list-style: decimal;
  border: 1px solid var(--wenlan-border, #d4d4d4);
  border-radius: 6px;
  background: var(--editorBgColor, #fff);
}

.batch-target-items li {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 0;
  font-size: 13px;
  line-height: 1.4;
}

.batch-target-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--editorColor, #333);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-target-dirty {
  flex: none;
  color: #d4881a;
  font-size: 10px;
}

.publish-step,
.publish-error {
  font-size: 12px;
  color: var(--editorColor60, #666);
}

.publish-step {
  color: #185fa5;
}

.publish-error {
  color: #a32d2d;
  word-break: break-all;
}

/* 成功页跟随编辑器主题（与登录卡同源变量）：主题色圆章 + 柔和底摘要卡，
   浅/深主题各自成立，不用硬编码绿。 */
.publish-done {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px 0 8px;
}

.done-emblem {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}

.done-emblem-halo {
  fill: var(--themeColor20);
}

.done-emblem-disc {
  fill: var(--themeColor);
}

.done-emblem-tick {
  fill: none;
  stroke: #fff;
  stroke-width: 3.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.done-title {
  margin-bottom: 18px;
  color: var(--editorColor80);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.5px;
}

.done-meta {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 68px 1fr;
  align-items: baseline;
  gap: 12px 10px;
  width: 100%;
  max-width: 100%;
  margin: 0;
  padding: 16px 18px;
  border-radius: 10px;
  background: var(--editorColor04);
}

.done-meta dt {
  color: var(--editorColor50);
  font-size: 12px;
}

.done-meta dd {
  margin: 0;
  color: var(--editorColor80);
  font-size: 13px;
  word-break: break-all;
}
</style>
