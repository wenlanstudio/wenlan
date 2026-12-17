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
  const openExternalMock = vi.fn()
  const handleMock = vi.fn()
  return {
    spawnMock,
    execFileSyncMock,
    openExternalMock,
    handleMock,
    winType: { value: 'editor' as string },
    prefs: { value: {} as Record<string, unknown> }
  }
})

vi.mock('electron', () => ({
  app: {
    // samples.ts 用 getAppPath()/isPackaged 定位仓库根 samples/（唯一规范源）。
    // vitest 的 cwd 是 packages/desktop，故 ../../samples 命中仓库根。
    getAppPath: () => path.resolve(__dirname, '..', '..', '..'),
    isPackaged: false,
    getPath: (name: string) => name === 'userData' ? tmpUserData : os.homedir()
  },
  BrowserWindow: {
    fromWebContents: () => ({ type: hoisted.winType.value })
  },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      hoisted.handleMock(channel, fn)
    }
  },
  shell: { openExternal: hoisted.openExternalMock },
  // 单测不提供 showMessageBox：ensureSpecForAi 静默跳过，由各用例显式 generateSpec。
  dialog: {}
}))

vi.mock('child_process', () => ({
  default: { spawn: hoisted.spawnMock, execFileSync: hoisted.execFileSyncMock },
  spawn: hoisted.spawnMock,
  execFileSync: hoisted.execFileSyncMock
}))

vi.mock('electron-log', () => ({
  default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const tmpUserData = path.join(os.tmpdir(), 'wenlan-ai-test-userdata')
fs.mkdirSync(tmpUserData, { recursive: true })
const tmpPrefs = path.join(tmpUserData, 'preferences.json')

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
    hoisted.execFileSyncMock.mockReset()
    hoisted.openExternalMock.mockReset()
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

  it('P1 writes the task file with intent, selection and source', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-task-'))
    const write = await getHandler('mt::ai::write-task')
    const result = await write({ sender: {} }, {
      dir,
      intent: 'rewrite',
      selection: '### HDFS\n\nsome text',
      source: path.join(dir, 'doc', '3-HDFS.md'),
      customText: ''
    }) as { ok: boolean; path: string }
    expect(result.ok).toBe(true)
    const content = fs.readFileSync(result.path, 'utf8')
    expect(content).toContain('intent: rewrite')
    expect(content).toContain('spec: AGENTS.md')
    expect(content).toContain('### HDFS')
    expect(content).toContain('按 AGENTS.md 的文览写作规范改写')
  })

  it('console AI writes the corresponding code block and output context', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-console-task-'))
    const write = await getHandler('mt::ai::write-task')
    const result = await write({ sender: {} }, {
      dir,
      intent: 'ask',
      selection: 'bash: foo: command not found',
      source: path.join(dir, 'doc', '8-1-ZooKeeper.md'),
      codeBlock: 'ls -la\nfoo',
      execContext: { line: 6, end: 9, lang: 'bash', output: 'bash: foo: command not found' }
    }) as { ok: boolean; path: string }
    expect(result.ok).toBe(true)
    const content = fs.readFileSync(result.path, 'utf8')
    expect(content).toContain('line: 6')
    expect(content).toContain('end: 9')
    expect(content).toContain('lang: bash')
    expect(content).toContain('## 对应代码块')
    expect(content).toContain('```bash\nls -la\nfoo\n```')
    expect(content).toContain('## 运行输出')
    expect(content).toContain('bash: foo: command not found')
  })

  it('console AI truncates long output to the tail', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-console-tail-'))
    const write = await getHandler('mt::ai::write-task')
    const result = await write({ sender: {} }, {
      dir,
      intent: 'ask',
      selection: 'tail',
      source: path.join(dir, 'doc.md'),
      codeBlock: 'echo long',
      execContext: { line: 1, lang: 'bash', output: `${'X'.repeat(20000)}TAILMARK` }
    }) as { path: string }
    const content = fs.readFileSync(result.path, 'utf8')
    expect(content).toContain('仅保留尾部 20000 字符')
    expect(content).toContain('TAILMARK')
    expect(content).not.toContain('X'.repeat(19999))
  })

  it('project-model v2: only a course marker anchors nested AI calls', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-task-root-'))
    const nested = path.join(dir, 'doc', 'chapter')
    fs.mkdirSync(nested, { recursive: true })
    const write = await getHandler('mt::ai::write-task')
    const payload = {
      intent: 'ask' as const,
      selection: 'x',
      source: path.join(nested, 'd.md'),
      customText: ''
    }
    // 普通工程互不归属：嵌套目录各自为根。
    const plain = await write({ sender: {} }, { ...payload, dir: nested }) as { path: string }
    expect(plain.path).toBe(path.join(nested, '.wenlan', 'ai-task.md'))

    fs.mkdirSync(path.join(dir, '.wenlan'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.wenlan', 'project.json'), JSON.stringify({
      version: 2, kind: 'course', id: 'course-1', name: 'course', specTemplate: 1,
      course: { code: 'demo' }, dirs: { doc: 'doc', code: 'code' }
    }))
    const anchored = await write({ sender: {} }, { ...payload, dir: nested }) as { path: string }
    expect(anchored.path).toBe(path.join(dir, '.wenlan', 'ai-task.md'))
  })

  it('P1 writes AGENTS.md and CLAUDE.md once at project root, skipping existing ones', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-spec-'))
    const gen = await getHandler('mt::ai::generate-spec')
    const first = await gen({ sender: {} }, dir) as {
      ok: boolean; root: string; written: string[]; skipped: string[]; duplicates: string[]
    }
    expect(first.ok).toBe(true)
    expect(first.root).toBe(dir)
    expect(first.written).toHaveLength(2)
    expect(first.duplicates).toEqual([])
    expect(fs.existsSync(path.join(dir, '.wenlan', 'project.json'))).toBe(true)
    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')
    // AGENTS.md 是 samples/AUTHORING-SPEC.md 的原样副本，不再有独立硬编码模板。
    const spec = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', '..', 'samples', 'AUTHORING-SPEC.md'), 'utf8')
    expect(agents).toBe(spec)
    expect(agents).toContain('教学文档配置总表')
    expect(agents).toContain('.wenlan/ai-task.md')
    expect(agents).toContain('样例索引')
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'USER EDIT')
    const second = await gen({ sender: {} }, dir) as { ok: boolean; written: string[]; skipped: string[] }
    expect(second.written).toHaveLength(0)
    expect(second.skipped).toHaveLength(2)
    expect(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8')).toBe('USER EDIT')
  })

  it('P1 reports old nested specs and keeps them untouched', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-spec-root-'))
    const nested = path.join(dir, 'a', 'b', 'c', 'd')
    fs.mkdirSync(nested, { recursive: true })
    const gen = await getHandler('mt::ai::generate-spec')
    const first = await gen({ sender: {} }, dir) as { ok: boolean; root: string }
    expect(first.ok).toBe(true)

    fs.writeFileSync(path.join(nested, 'AGENTS.md'), 'OLD NESTED SPEC')
    const second = await gen({ sender: {} }, dir) as {
      ok: boolean; root: string; written: string[]; skipped: string[]; duplicates: string[]
    }
    expect(second.root).toBe(dir)
    expect(second.written).toHaveLength(0)
    expect(fs.existsSync(path.join(nested, 'CLAUDE.md'))).toBe(false)
    expect(second.duplicates).toContain(path.join('a', 'b', 'c', 'd', 'AGENTS.md'))
    // 旧文件只提示，不删除、不覆盖。
    expect(fs.readFileSync(path.join(nested, 'AGENTS.md'), 'utf8')).toBe('OLD NESTED SPEC')
  })

  it('P2 defaults zcode to --open-workspace instead of a bare {dir}', async() => {
    const { DEFAULT_AGENTS } = await import('../../../src/main/ipc/ai')
    const zcode = DEFAULT_AGENTS.find(a => a.id === 'zcode')
    expect(zcode?.args).toEqual(['--open-workspace', '{dir}'])
  })

  const writeZcodePrefs = (exe: string): void => {
    fs.writeFileSync(exe, '')
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      externalAgents: [{
        id: 'zcode', label: 'ZCode', command: exe,
        args: ['--open-workspace', '{dir}'], enabled: true
      }]
    }))
  }

  it('ZCode already running: opens the workspace via deep link, no 2nd spawn', async() => {
    const exe = path.join(os.tmpdir(), 'zcode-running-test.exe')
    writeZcodePrefs(exe)
    // configured command 命中后不再探测 PATH；这里只影响进程探测那一次调用。
    hoisted.execFileSyncMock.mockReturnValue('"Image Name","PID"\r\n"ZCode.exe","1234"\r\n')
    const launch = await getHandler('mt::ai::launch-external')
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcode-cwd-'))
    const result = await launch({ sender: {} }, 'zcode', targetDir, false) as { ok: boolean }
    expect(result.ok).toBe(true)
    expect(hoisted.openExternalMock).toHaveBeenCalledWith(
      `zcode://workspace/open?path=${encodeURIComponent(targetDir)}`
    )
    expect(hoisted.spawnMock).not.toHaveBeenCalled()
    fs.unlinkSync(exe)
  })

  it('ZCode not running: keeps the original spawn path', async() => {
    const exe = path.join(os.tmpdir(), 'zcode-cold-test.exe')
    writeZcodePrefs(exe)
    hoisted.execFileSyncMock.mockReturnValue('INFO: No tasks are running which match the specified criteria.')
    const launch = await getHandler('mt::ai::launch-external')
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcode-cold-'))
    const result = await launch({ sender: {} }, 'zcode', targetDir, false) as { ok: boolean }
    expect(result.ok).toBe(true)
    expect(hoisted.spawnMock).toHaveBeenCalledWith(
      exe,
      ['--open-workspace', targetDir],
      expect.objectContaining({ cwd: targetDir, detached: true })
    )
    expect(hoisted.openExternalMock).not.toHaveBeenCalled()
    fs.unlinkSync(exe)
  })

  it('ZCode deep link failure falls back to spawn (async, without blocking reply)', async() => {
    const exe = path.join(os.tmpdir(), 'zcode-fallback-test.exe')
    writeZcodePrefs(exe)
    hoisted.execFileSyncMock.mockReturnValue('"ZCode.exe","1234"')
    hoisted.openExternalMock.mockRejectedValueOnce(new Error('no protocol handler'))
    const launch = await getHandler('mt::ai::launch-external')
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcode-fb-'))
    const result = await launch({ sender: {} }, 'zcode', targetDir, false) as { ok: boolean }
    expect(result.ok).toBe(true)
    // 回退在 .catch 微任务里发生，handler 已先返回；等一拍再断言。
    await vi.waitFor(() => {
      expect(hoisted.spawnMock).toHaveBeenCalledWith(
        exe, ['--open-workspace', targetDir], expect.anything()
      )
    })
    fs.unlinkSync(exe)
  })

  it('ZCode deep link that never settles does NOT hang the launch IPC', async() => {
    const exe = path.join(os.tmpdir(), 'zcode-hang-test.exe')
    writeZcodePrefs(exe)
    hoisted.execFileSyncMock.mockReturnValue('"ZCode.exe","1234"')
    // 复现卡死根因：ShellExecute/DDE 交给已运行实例后 openExternal 永不 settle。
    hoisted.openExternalMock.mockReturnValueOnce(new Promise<void>(() => { /* never resolves */ }))
    const launch = await getHandler('mt::ai::launch-external')
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcode-hang-'))
    const result = await Promise.race([
      launch({ sender: {} }, 'zcode', targetDir, false) as Promise<{ ok: boolean }>,
      new Promise<'TIMEOUT'>(resolve => setTimeout(() => resolve('TIMEOUT'), 200))
    ])
    expect(result).toEqual({ ok: true })
    expect(hoisted.openExternalMock).toHaveBeenCalledWith(
      `zcode://workspace/open?path=${encodeURIComponent(targetDir)}`
    )
    expect(hoisted.spawnMock).not.toHaveBeenCalled()
    fs.unlinkSync(exe)
  })

  const writeEmptyZcodePrefs = (): void => {
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      externalAgents: [{
        id: 'zcode', label: 'ZCode', command: '',
        args: ['--open-workspace', '{dir}'], enabled: true
      }]
    }))
  }

  const withInstallRoots = async(pf: string, local: string): Promise<Array<{ id: string; command: string; source: string; available: boolean }>> => {
    const saved = {
      pf: process.env.ProgramFiles,
      pf86: process.env['ProgramFiles(x86)'],
      w6432: process.env.ProgramW6432,
      local: process.env.LOCALAPPDATA
    }
    process.env.ProgramFiles = pf
    delete process.env['ProgramFiles(x86)']
    delete process.env.ProgramW6432
    process.env.LOCALAPPDATA = local
    try {
      const detect = await getHandler('mt::ai::detect-agents')
      return await detect({ sender: {} }) as Array<{
        id: string; command: string; source: string; available: boolean
      }>
    } finally {
      for (const [key, value] of Object.entries({
        ProgramFiles: saved.pf,
        'ProgramFiles(x86)': saved.pf86,
        ProgramW6432: saved.w6432,
        LOCALAPPDATA: saved.local
      })) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }

  it('detects ZCode installed under Program Files without a registry entry', async() => {
    const pf = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pf-'))
    const exe = path.join(pf, 'ZCode', 'ZCode.exe')
    fs.mkdirSync(path.dirname(exe), { recursive: true })
    fs.writeFileSync(exe, '')
    const local = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-local-'))
    writeEmptyZcodePrefs()
    const result = await withInstallRoots(pf, local)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ id: 'zcode', command: exe, source: 'install-dir', available: true })
  })

  it('detects ZCode from the zcode:// protocol handler when no uninstall entry exists', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-proto-'))
    const exe = path.join(dir, 'ZCode.exe')
    fs.writeFileSync(exe, '')
    hoisted.execFileSyncMock.mockImplementation((cmd: string) => {
      if (cmd === 'powershell.exe') return `"${exe}" -- "%1"`
      throw new Error(`unexpected probe: ${cmd}`)
    })
    writeEmptyZcodePrefs()
    const result = await withInstallRoots(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pf-empty-')),
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-local-empty-'))
    )
    expect(result[0]).toMatchObject({ id: 'zcode', command: exe, source: 'registry', available: true })
  })

  it('recovers ZCode from registry stdout when PowerShell exits non-zero', async() => {
    // 实测本机：注册表脚本 stdout 有正确协议命令，但 -ErrorAction SilentlyContinue
    // 让退出码变 1，execFileSync 抛错。旧实现 catch 丢弃 stdout ⇒ 探测不到 ⇒
    // 浮层 option disabled、Agent 按钮点不动。
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-reg-nonzero-'))
    const exe = path.join(dir, 'ZCode.exe')
    fs.writeFileSync(exe, '')
    hoisted.execFileSyncMock.mockImplementation((cmd: string) => {
      if (cmd === 'powershell.exe') {
        const err = new Error('Command failed: powershell.exe') as Error & { stdout: string; status: number }
        err.stdout = `"${exe}" -- "%1"`
        err.status = 1
        throw err
      }
      throw new Error(`unexpected probe: ${cmd}`)
    })
    writeEmptyZcodePrefs()
    const result = await withInstallRoots(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pf-nonzero-')),
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-local-nonzero-'))
    )
    expect(result[0]).toMatchObject({ id: 'zcode', command: exe, source: 'registry', available: true })
  })

  it('falls back to a zcode CLI on PATH', async() => {
    hoisted.execFileSyncMock.mockImplementation((cmd: string) => {
      if (cmd === 'powershell.exe') return ''
      if (cmd === 'where.exe') return 'C:\\tools\\zcode.exe\r\n'
      throw new Error(`unexpected probe: ${cmd}`)
    })
    writeEmptyZcodePrefs()
    const result = await withInstallRoots(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pf-empty-')),
      fs.mkdtempSync(path.join(os.tmpdir(), 'ai-local-empty-'))
    )
    expect(result[0]).toMatchObject({ id: 'zcode', command: 'zcode.exe', source: 'path', available: true })
  })

  it('P1 refuses task file and spec generation in teaching window', async() => {
    hoisted.winType.value = 'teaching'
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-teach-'))
    const write = await getHandler('mt::ai::write-task')
    const writeResult = await write({ sender: {} }, {
      dir, intent: 'ask', selection: 'x', source: '', customText: ''
    }) as { ok: boolean }
    expect(writeResult.ok).toBe(false)
    expect(fs.existsSync(path.join(dir, '.wenlan'))).toBe(false)
    const gen = await getHandler('mt::ai::generate-spec')
    const genResult = await gen({ sender: {} }, dir) as { ok: boolean }
    expect(genResult.ok).toBe(false)
    expect(fs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(false)
  })
})
