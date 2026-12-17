import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('electron', () => ({
  app: { whenReady: () => Promise.resolve() },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (buffer: Buffer) => buffer.toString()
  },
  ipcMain: { handle: vi.fn() }
}))

vi.mock('electron-log', () => ({
  default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const tmpUserData = path.join(os.tmpdir(), 'wenlan-auth-refresh-test')
const enc = (value: string): string => Buffer.from(value).toString('base64')
const jsonResponse = (status: number, payload: unknown): Response => ({
  ok: status >= 200 && status < 300,
  status,
  text: async() => JSON.stringify(payload)
} as unknown as Response)

const writeProfile = (): void => {
  fs.mkdirSync(tmpUserData, { recursive: true })
  fs.writeFileSync(path.join(tmpUserData, 'auth-profiles.json'), JSON.stringify({
    activeKey: '2:1',
    profiles: [{
      key: '2:1',
      kind: 'regular',
      persisted: {
        tenantId: 2,
        encAccessToken: enc('old-access'),
        encRefreshToken: enc('old-refresh'),
        expiresAt: '',
        user: { id: 1, username: 'tester', nickname: 'tester', avatar: '' },
        roles: []
      }
    }]
  }))
}

const loadAuth = async() => {
  vi.resetModules()
  const auth = await import('../../../src/main/auth')
  auth.initAuthManager(tmpUserData)
  return auth.getAuthManager()
}

describe('AuthManager token refresh', () => {
  beforeEach(() => {
    fs.rmSync(tmpUserData, { recursive: true, force: true })
    writeProfile()
    vi.unstubAllGlobals()
  })

  it('refreshes token and retries request once after a business 401', async() => {
    let quotaCalls = 0
    let refreshCalls = 0
    const fetchMock = vi.fn(async(url: string, init?: { headers?: Record<string, string> }) => {
      if (url.includes('/system/auth/get-permission-info')) {
        return jsonResponse(200, {
          code: 0,
          data: { user: { id: 1, username: 'tester', nickname: 'tester' }, roles: [] }
        })
      }
      if (url.includes('/system/auth/refresh-token')) {
        refreshCalls += 1
        return jsonResponse(200, {
          code: 0,
          data: {
            userId: 1,
            accessToken: 'new-access',
            refreshToken: 'new-refresh',
            expiresTime: '2026-12-18T00:00:00Z'
          }
        })
      }
      if (url.includes('/ai-chat/quota')) {
        quotaCalls += 1
        if (init?.headers?.Authorization === 'Bearer new-access') {
          return jsonResponse(200, { code: 0, data: { remaining: 5 } })
        }
        return jsonResponse(200, { code: 401, msg: 'token expired' })
      }
      throw new Error(`unexpected fetch ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const auth = await loadAuth()
    const result = await auth.request<{ remaining: number }>({ url: '/ai-chat/quota', method: 'GET' })

    expect(result).toMatchObject({ ok: true, data: { remaining: 5 } })
    expect(quotaCalls).toBe(2)
    expect(refreshCalls).toBe(1)
    expect(auth.getAccessToken()).toBe('new-access')
  })

  it('deduplicates concurrent refresh requests', async() => {
    let refreshCalls = 0
    const fetchMock = vi.fn(async(url: string) => {
      if (url.includes('/system/auth/get-permission-info')) {
        return jsonResponse(200, { code: 0, data: { user: { id: 1, username: 'tester' }, roles: [] } })
      }
      if (url.includes('/system/auth/refresh-token')) {
        refreshCalls += 1
        await new Promise(resolve => setTimeout(resolve, 20))
        return jsonResponse(200, {
          code: 0,
          data: {
            userId: 1,
            accessToken: 'new-access',
            refreshToken: 'new-refresh',
            expiresTime: '2026-12-18T00:00:00Z'
          }
        })
      }
      throw new Error(`unexpected fetch ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const auth = await loadAuth()
    const tokens = await Promise.all([auth.refreshAccessToken(), auth.refreshAccessToken()])

    expect(tokens).toEqual(['new-access', 'new-access'])
    expect(refreshCalls).toBe(1)
  })
})
