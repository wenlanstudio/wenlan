/**
 * 考试卷卡片 ↔ wenshu 判分/草稿 API 桥（ASSESSMENT-DELIVERY §五/§八）。
 *
 * renderer 不持 token：全部经主进程 `auth::request` 代理（自动注入
 * Authorization + tenant-id）。本模块零 Vue 依赖，便于单测。
 */
import type { IQuizAnswerPayload } from '@muyajs/core'
import type { AuthRequestResult } from '@shared/types/auth'

export interface IAssessmentContext {
  releaseId: number
  sessionId?: string
}

const invokeAuth = <T = unknown>(url: string, method: 'GET' | 'POST', data?: unknown, params?: Record<string, string | number>): Promise<AuthRequestResult<T>> =>
  window.electron.ipcRenderer.invoke('auth::request', { url, method, data, params }) as Promise<AuthRequestResult<T>>

/** 文本型作答（fill/essay/code 卡）：证据与草稿都走 text，不走 selected。 */
const isTextKind = (kind: string): boolean => kind === 'fill' || kind === 'essay' || kind === 'code'

/** 草稿上行：quiz 选择/CODE 块；按 questionKey 幂等覆盖。 */
export const saveDraft = async(ctx: IAssessmentContext, payload: IQuizAnswerPayload): Promise<AuthRequestResult> => {
  if (!ctx.releaseId || !payload.questionId) return { ok: false, status: 0, data: undefined, error: 'missing releaseId/questionId' }
  return invokeAuth('/teaching/student/draft', 'POST', {
    releaseId: ctx.releaseId,
    questionKey: payload.questionId,
    draftJson: JSON.stringify(isTextKind(payload.kind)
      ? { text: payload.text }
      : { selected: payload.selected })
  })
}

/** 显式提交本题：服务端以私有载荷比对，客户端 verdict 不采信。 */
export const submitAnswer = async(ctx: IAssessmentContext, payload: IQuizAnswerPayload): Promise<AuthRequestResult> => {
  if (!ctx.releaseId || !payload.questionId) return { ok: false, status: 0, data: undefined, error: 'missing releaseId/questionId' }
  const idempotencyKey = `${ctx.sessionId ?? 'exam'}:${payload.questionId}:${Date.now()}`
  const evidence = isTextKind(payload.kind) ? payload.text ?? '' : JSON.stringify(payload.selected)
  return invokeAuth('/teaching/student/assessment/submit', 'POST', {
    releaseId: ctx.releaseId,
    questionKey: payload.questionId,
    idempotencyKey,
    verdict: null, // 服务端判定，客户端不预判
    evidenceContent: evidence,
    evidenceJson: JSON.stringify(payload)
  })
}

/** 拉我在这份发布物上的草稿（断线续答/崩溃恢复）。 */
export const loadDrafts = async(ctx: IAssessmentContext): Promise<Record<string, unknown>> => {
  if (!ctx.releaseId) return {}
  const res = await invokeAuth<Array<{ questionKey: string; draftJson: string }>>(
    '/teaching/student/draft', 'GET', undefined, { releaseId: ctx.releaseId })
  if (!res.ok || !Array.isArray(res.data)) return {}
  const out: Record<string, unknown> = {}
  for (const d of res.data) {
    try { out[d.questionKey] = JSON.parse(d.draftJson) } catch { /* 坏草稿不阻塞开卷 */ }
  }
  return out
}

/** 防抖器：同一题的选择变化只在静默 delay 后上行一次。 */
export const debounceByQuestion = <T extends { questionId: string | null }>(
  delayMs: number,
  fn: (payload: T) => void
): ((payload: T) => void) => {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  return (payload: T) => {
    const key = payload.questionId ?? '__anonymous__'
    const prev = timers.get(key)
    if (prev) clearTimeout(prev)
    timers.set(key, setTimeout(() => { timers.delete(key); fn(payload) }, delayMs))
  }
}
