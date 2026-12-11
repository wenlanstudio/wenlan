/**
 * 简单轨 v0.5 底座定向单测（external-ai-bridge.md §4.5）：
 * 门控 / keytar 存储 / 不在 preferences.json 落 key / SSE 逐帧与取消。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const hoisted = vi.hoisted(() => {
  const handleMock = vi.fn()
  const keytarMock = {
    getPassword: vi.fn(async() => ''),
    setPassword: vi.fn(async() => {})
  }
  const fetchMock = vi.fn()
  return {
    handleMock,
    keytarMock,
    fetchMock,
    winType: { value: 'editor' as string },
    prefs: { value: {} as Record<string, unknown> },
    destroyed: { value: false }
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: () => path.resolve(__dirname, '..', '..', '..'),
    isPackaged: false,
    getPath: (name: string) => name === 'userData' ? tmpUserData : os.homedir()
  },
  BrowserWindow: {
    fromWebContents: () => ({ type: hoisted.winType.value })
  },
  dialog: {},
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      hoisted.handleMock(channel, fn)
    }
  }
}))

vi.mock('child_process', () => ({
  default: { spawn: vi.fn(), execFileSync: vi.fn() },
  spawn: vi.fn(),
  execFileSync: vi.fn()
}))

vi.mock('electron-log', () => ({
  default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

vi.mock('keytar', () => ({
  default: hoisted.keytarMock,
  ...hoisted.keytarMock
}))

const tmpUserData = path.join(os.tmpdir(), 'wenlan-ai-chat-test-userdata')
fs.mkdirSync(tmpUserData, { recursive: true })
const tmpPrefs = path.join(tmpUserData, 'preferences.json')

const getHandler = async(channel: string) => {
  const { registerAiHandlers } = await import('../../../src/main/ipc/ai')
  registerAiHandlers()
  const call = hoisted.handleMock.mock.calls.find(c => c[0] === channel)
  if (!call) throw new Error(`handler not registered: ${channel}`)
  return call[1] as (...args: unknown[]) => Promise<unknown>
}

const editorEvent = () => ({
  sender: {
    isDestroyed: () => hoisted.destroyed.value,
    send: vi.fn(),
    once: vi.fn(),
    removeListener: vi.fn()
  }
})

const sseResponse = (frames: string[]) => ({
  ok: true,
  status: 200,
  body: {
    getReader: () => {
      let i = 0
      return {
        read: async() => {
          if (i >= frames.length) return { done: true, value: undefined }
          const value = new TextEncoder().encode(frames[i++])
          return { done: false, value }
        }
      }
    }
  },
  text: async() => ''
})

describe('in-app AI chat base (v0.5)', () => {
  beforeEach(() => {
    vi.resetModules()
    hoisted.handleMock.mockClear()
    hoisted.keytarMock.getPassword.mockClear()
    hoisted.keytarMock.setPassword.mockClear()
    hoisted.fetchMock.mockReset()
    hoisted.winType.value = 'editor'
    hoisted.destroyed.value = false
    hoisted.keytarMock.getPassword.mockResolvedValue('')
    try { fs.unlinkSync(tmpPrefs) } catch { /* no file */ }
    // vitest 的全局 fetch 由测试覆写，避免真实出网。
    vi.stubGlobal('fetch', hoisted.fetchMock)
  })

  it('refuses ask in teaching window', async() => {
    hoisted.winType.value = 'teaching'
    const ask = await getHandler('mt::ai::ask')
    const result = await ask(editorEvent(), { text: 'hi' }) as { ok: boolean }
    expect(result.ok).toBe(false)
    expect(hoisted.fetchMock).not.toHaveBeenCalled()
  })

  it('stores API key in keytar and never writes it into preferences.json', async() => {
    const setApiKey = await getHandler('mt::ai::set-api-key')
    const result = await setApiKey(editorEvent(), 'sk-test-123') as { ok: boolean; hasKey: boolean }
    expect(result).toMatchObject({ ok: true, hasKey: true })
    expect(hoisted.keytarMock.setPassword).toHaveBeenCalledWith('marktext', 'ai-provider-api-key', 'sk-test-123')
    expect(fs.existsSync(tmpPrefs)).toBe(false)
  })

  it('asks with configured provider and streams SSE chunks by requestId', async() => {
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      aiProvider: { enabled: true, baseURL: 'https://example.com/v1', model: 'test-model' }
    }))
    hoisted.keytarMock.getPassword.mockResolvedValue('sk-test')
    hoisted.fetchMock.mockResolvedValue(sseResponse([
      'data: {"choices":[{"delta":{"content":"A"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"B"}}]}\n\n',
      'data: [DONE]\n\n'
    ]))
    const e = editorEvent()
    const ask = await getHandler('mt::ai::ask')
    const result = await ask(e, { text: 'hello', selection: '选区内容', intent: 'explain' }) as { ok: boolean; requestId: string }
    expect(result.ok).toBe(true)
    expect(result.requestId).toBeTruthy()
    // invoke 立即返回；流在微任务里跑，等一拍让 onDelta 推完。
    await new Promise(resolve => setTimeout(resolve, 20))
    const sent = (e.sender.send as ReturnType<typeof vi.fn>).mock.calls
      .filter(c => c[0] === 'mt::ai::ask-chunk')
      .map(c => c[1] as { requestId: string; text: string; done: boolean })
    expect(sent.map(c => c.text).join('')).toBe('AB')
    expect(sent[sent.length - 1].done).toBe(true)
    expect(sent.every(c => c.requestId === result.requestId)).toBe(true)
    const init = hoisted.fetchMock.mock.calls[0][1] as { body: string; headers: Record<string, string> }
    expect(init.headers.Authorization).toBe('Bearer sk-test')
    expect(JSON.parse(init.body).model).toBe('test-model')
    expect(JSON.parse(init.body).stream).toBe(true)
  })

  it('rejects ask when in-app chat is disabled', async() => {
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      aiProvider: { enabled: false, baseURL: '', model: '' }
    }))
    const ask = await getHandler('mt::ai::ask')
    const result = await ask(editorEvent(), { text: 'hi' }) as { ok: boolean }
    expect(result.ok).toBe(false)
    expect(hoisted.fetchMock).not.toHaveBeenCalled()
  })

  it('falls back to DEEPSEEK_API_KEY env when keytar is empty', async() => {
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      aiProvider: { enabled: true, baseURL: 'https://example.com/v1', model: 'm' }
    }))
    hoisted.keytarMock.getPassword.mockResolvedValue('')
    const prev = process.env.DEEPSEEK_API_KEY
    process.env.DEEPSEEK_API_KEY = 'sk-from-env'
    try {
      const hasKey = await getHandler('mt::ai::has-api-key')
      expect(await hasKey(editorEvent())).toMatchObject({ ok: true, hasKey: true })
      hoisted.fetchMock.mockResolvedValue(sseResponse(['data: [DONE]\n\n']))
      const ask = await getHandler('mt::ai::ask')
      const result = await ask(editorEvent(), { text: 'hi' }) as { ok: boolean }
      expect(result.ok).toBe(true)
      await new Promise(resolve => setTimeout(resolve, 10))
      const init = hoisted.fetchMock.mock.calls[0][1] as { headers: Record<string, string> }
      expect(init.headers.Authorization).toBe('Bearer sk-from-env')
      // keytar 手填值优先于 env。
      hoisted.keytarMock.getPassword.mockResolvedValue('sk-keytar')
      hoisted.fetchMock.mockClear()
      hoisted.fetchMock.mockResolvedValue(sseResponse(['data: [DONE]\n\n']))
      await ask(editorEvent(), { text: 'hi' })
      await new Promise(resolve => setTimeout(resolve, 10))
      const init2 = hoisted.fetchMock.mock.calls[0][1] as { headers: Record<string, string> }
      expect(init2.headers.Authorization).toBe('Bearer sk-keytar')
    } finally {
      if (prev === undefined) delete process.env.DEEPSEEK_API_KEY
      else process.env.DEEPSEEK_API_KEY = prev
    }
  })

  it('cancel aborts an active request', async() => {
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      aiProvider: { enabled: true, baseURL: 'https://example.com/v1', model: 'm' }
    }))
    hoisted.keytarMock.getPassword.mockResolvedValue('sk')
    // 永不结束的流，模拟中断场景。
    hoisted.fetchMock.mockReturnValue({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async() => new Promise(() => {}) }) },
      text: async() => ''
    })
    const ask = await getHandler('mt::ai::ask')
    const cancel = await getHandler('mt::ai::ask-cancel')
    const started = await ask(editorEvent(), { text: 'hi' }) as { ok: boolean; requestId: string }
    const result = await cancel(editorEvent(), started.requestId) as { ok: boolean }
    expect(result.ok).toBe(true)
    const signal = hoisted.fetchMock.mock.calls[0][1].signal as AbortSignal
    expect(signal.aborted).toBe(true)
  })
})
