/**
 * 外部 AI 桥接 P0 定向单测：探测优先级、教学窗拒绝、spawn 参数替换。
 * external-ai-bridge.md §9 P0 / §6 门控。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const hoisted = vi.hoisted(() => {
  const spawnMock = vi.fn(() => ({
    on: vi.fn(),
    unref: vi.fn()
  }))
  const execFileSyncMock = vi.fn()
  const handleMock = vi.fn()
  return {
    spawnMock,
    execFileSyncMock,
    handleMock,
    winType: { value: 'editor' as string },
    prefs: { value: {} as Record<string, unknown> }
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'userData' ? os.tmpdir() : os.homedir()
  },
  BrowserWindow: {
    fromWebContents: () => ({ type: hoisted.winType.value })
  },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      hoisted.handleMock(channel, fn)
    }
  }
}))

vi.mock('child_process', () => ({
  default: { spawn: hoisted.spawnMock, execFileSync: hoisted.execFileSyncMock },
  spawn: hoisted.spawnMock,
  execFileSync: hoisted.execFileSyncMock
}))

vi.mock('electron-log', () => ({
  default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const tmpPrefs = path.join(os.tmpdir(), 'preferences.json')

const getHandler = async(channel: string) => {
  const { registerAiHandlers } = await import('../../../src/main/ipc/ai')
  registerAiHandlers()
  const call = hoisted.handleMock.mock.calls.find(c => c[0] === channel)
  if (!call) throw new Error(`handler not registered: ${channel}`)
  return call[1] as (...args: unknown[]) => Promise<unknown>
}

describe('external AI bridge P0', () => {
  beforeEach(() => {
    vi.resetModules()
    hoisted.handleMock.mockClear()
    hoisted.spawnMock.mockClear()
    hoisted.execFileSyncMock.mockClear()
    hoisted.winType.value = 'editor'
    hoisted.prefs.value = {}
    try { fs.unlinkSync(tmpPrefs) } catch { /* no file */ }
  })

  it('detects a manually configured executable without probing', async() => {
    const exe = path.join(os.tmpdir(), 'my-ai.exe')
    fs.writeFileSync(exe, '')
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      externalAgents: [{
        id: 'custom', label: 'Custom', command: exe, args: ['{dir}'], enabled: true
      }]
    }))
    const detect = await getHandler('mt::ai::detect-agents')
    const result = await detect({ sender: {} }) as Array<{ id: string; source: string; available: boolean }>
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ id: 'custom', source: 'configured', available: true })
    fs.unlinkSync(exe)
  })

  it('refuses launch in teaching window', async() => {
    hoisted.winType.value = 'teaching'
    const launch = await getHandler('mt::ai::launch-external')
    const result = await launch({ sender: {} }, 'zcode', os.tmpdir()) as { ok: boolean }
    expect(result.ok).toBe(false)
    expect(hoisted.spawnMock).not.toHaveBeenCalled()
  })

  it('replaces {dir} with the requested working directory on launch', async() => {
    const exe = path.join(os.tmpdir(), 'ai-spawn-test.exe')
    fs.writeFileSync(exe, '')
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      externalAgents: [{
        id: 'custom', label: 'Custom', command: exe, args: ['--workspace', '{dir}'], enabled: true
      }]
    }))
    const launch = await getHandler('mt::ai::launch-external')
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-cwd-'))
    const result = await launch({ sender: {} }, 'custom', targetDir) as { ok: boolean }
    expect(result.ok).toBe(true)
    expect(hoisted.spawnMock).toHaveBeenCalledWith(
      exe,
      ['--workspace', targetDir],
      expect.objectContaining({ cwd: targetDir, detached: true })
    )
    fs.unlinkSync(exe)
  })
})
