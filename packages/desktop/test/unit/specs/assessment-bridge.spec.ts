import { beforeEach, describe, expect, it, vi } from 'vitest'
import { debounceByQuestion, loadDrafts, saveDraft, submitAnswer } from '@/node/assessmentBridge'

// 考试卷卡片 ↔ wenshu API 桥：renderer 不持 token，全经 auth::request 代理。
const invoke = vi.fn()
beforeEach(() => {
  invoke.mockReset()
  Object.defineProperty(window, 'electron', {
    value: { ipcRenderer: { invoke } },
    configurable: true
  })
})

const payload = (over: Record<string, unknown> = {}) => ({
  questionId: 'q1', kind: 'single' as const, selected: [1], text: null, ...over
})

describe('assessment bridge', () => {
  it('saves quiz selection as draft through auth::request', async() => {
    invoke.mockResolvedValue({ ok: true, status: 200, data: null })
    await saveDraft({ releaseId: 7, sessionId: 's1' }, payload())
    expect(invoke).toHaveBeenCalledWith('auth::request', expect.objectContaining({
      url: '/teaching/student/draft', method: 'POST',
      data: expect.objectContaining({ releaseId: 7, questionKey: 'q1' })
    }))
    expect(JSON.parse(invoke.mock.calls[0][1].data.draftJson)).toEqual({ selected: [1] })
  })

  it('submits without a client verdict (server judges)', async() => {
    invoke.mockResolvedValue({ ok: true, status: 200, data: null })
    await submitAnswer({ releaseId: 7, sessionId: 's1' }, payload())
    const body = invoke.mock.calls[0][1].data
    expect(body.verdict).toBeNull()
    expect(body.idempotencyKey).toContain('s1:q1:')
    expect(body.evidenceContent).toBe('[1]')
  })

  it('refuses to send when context is incomplete', async() => {
    const res = await saveDraft({ releaseId: 0 }, payload())
    expect(res.ok).toBe(false)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('loads drafts and parses each question JSON', async() => {
    invoke.mockResolvedValue({ ok: true, status: 200, data: [
      { questionKey: 'q1', draftJson: '{"selected":[2]}' },
      { questionKey: 'q2', draftJson: 'bad-json' }
    ] })
    const drafts = await loadDrafts({ releaseId: 7 })
    expect(drafts).toEqual({ q1: { selected: [2] } }) // 坏草稿不阻塞
  })

  it('routes code card answers through text, not selected', async() => {
    invoke.mockResolvedValue({ ok: true, status: 200, data: null })
    await saveDraft({ releaseId: 7 }, payload({ kind: 'code', text: 'class A {}', selected: [] }))
    expect(JSON.parse(invoke.mock.calls[0][1].data.draftJson)).toEqual({ text: 'class A {}' })
    await submitAnswer({ releaseId: 7, sessionId: 's' }, payload({ kind: 'code', text: 'class A {}', selected: [] }))
    expect(invoke.mock.calls[1][1].data.evidenceContent).toBe('class A {}')
  })

  it('debounces per question so only the last selection is pushed', async() => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const debounced = debounceByQuestion<ReturnType<typeof payload>>(600, fn)
    debounced(payload())
    debounced(payload({ selected: [2] }))
    debounced(payload({ questionId: 'q2', selected: [0] }))
    await vi.advanceTimersByTimeAsync(700)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn.mock.calls[0][0].selected).toEqual([2])
    vi.useRealTimers()
  })
})
