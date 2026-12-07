import { beforeEach, describe, expect, it, vi } from 'vitest'

// 开发模式（devMode）文件树行为钉扎：历史行为=目录全显、文件仅 Markdown
// （chokidar ignored 回调里 hasMarkdownExtension 硬过滤）。开发模式打开后非
// Markdown 文件也要进树，但 node_modules/.asar 硬排除与 treePathExcludePatterns
// 卫生排除（含强制的 .wenlan）不得被绕过。
//
// 12-07 真机踩过的坑：过滤有**两处**——ignored 回调之外，bulk scan 的 add 处理
// 以 `if (meta.isMarkdown)` 把非 Markdown 又丢了一次（ignored 放行了也进不了树）。
// 开关必须同时管住两处，这里的用例分别钉死。
//
// 12-07 第二个坑（devMode 一并修掉）：初始扫描后的运行期 `add` 事件只在
// `file.isMarkdown` 时 send——开发模式下新建的 .py 永远不进树。修复后
// add() 对代码文件同样 send（内容已在加载；读取失败的静默跳过）。
type Handler = (...args: unknown[]) => void

const watchMock = vi.fn()
let handlers: Record<string, Handler>
const send = vi.fn()
const statMock = vi.hoisted(() => vi.fn(async() => ({ birthtime: new Date(0), mtimeMs: 0 })))

function fakeWatcher(): Record<string, unknown> {
  const w: Record<string, unknown> = {}
  handlers = {}
  w.on = vi.fn((event: string, handler: Handler) => {
    handlers[event] = handler
    return w
  })
  w.close = vi.fn()
  w.add = vi.fn()
  w.unwatch = vi.fn()
  return w
}

vi.mock('chokidar', () => ({
  default: {
    watch: (...args: unknown[]) => {
      watchMock(...args)
      return fakeWatcher()
    }
  }
}))

vi.mock('ced', () => ({ default: () => 'UTF-8' }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('fs/promises', async(importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, default: { ...(actual.default as object), stat: statMock }, stat: statMock }
})
// 运行期 add 对代码文件走 loadMarkdownFile 带内容——假路径读真盘必 ENOENT，
// mock 成纯内存返回（只验 send 门槛，不验内容加载本身）。
vi.mock('main_renderer/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn(async(pathname: string) => ({ pathname, markdown: 'mock' }))
}))

import Watcher from 'main_renderer/filesystem/watcher'

const PATTERNS = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/.wenlan/**',
  '**/__pycache__/**'
]

const ignoredOf = (): (pathname: string, fileInfo?: { isDirectory: () => boolean }) => boolean => {
  const call = watchMock.mock.calls.at(-1)
  expect(call).toBeTruthy()
  return (call![1] as { ignored: (...a: unknown[]) => boolean }).ignored as never
}

const watchWith = (preferences: Record<string, unknown>): void => {
  new Watcher({
    getItem: vi.fn((key: string) => preferences[key as keyof typeof preferences]),
    getAll: vi.fn(() => ({})),
    getPreferredEol: vi.fn(() => 'lf')
  } as never).watch({ id: 1, webContents: { send } } as never, '/project', 'dir')
}

describe('devMode — 文件树扩展名过滤（含运行期 add 修复）', () => {
  beforeEach(() => {
    watchMock.mockClear()
    send.mockClear()
    statMock.mockClear()
  })

  it('默认关：ignored 过滤非 Markdown，目录放行，卫生排除与 .wenlan 不受影响', () => {
    watchWith({ devMode: false, treePathExcludePatterns: PATTERNS })
    const ignored = ignoredOf()
    expect(ignored('/project/manage.py', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/第1章.ipynb', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/notes.md', { isDirectory: () => false })).toBe(false)
    expect(ignored('/project/demo', { isDirectory: () => true })).toBe(false)
    expect(ignored('/project/node_modules/x.js', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/.wenlan', { isDirectory: () => true })).toBe(true)
    expect(ignored('/project/.wenlan/ai-task.md', { isDirectory: () => false })).toBe(true)
  })

  it('开启后 ignored 放行非 Markdown；卫生排除与 .wenlan 仍排除', () => {
    watchWith({ devMode: true, treePathExcludePatterns: PATTERNS })
    const ignored = ignoredOf()
    expect(ignored('/project/manage.py', { isDirectory: () => false })).toBe(false)
    expect(ignored('/project/第1章.ipynb', { isDirectory: () => false })).toBe(false)
    expect(ignored('/project/chart.png', { isDirectory: () => false })).toBe(false)
    expect(ignored('/project/node_modules/x.js', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/__pycache__/a.pyc', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/dist/bundle.js', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/.wenlan', { isDirectory: () => true })).toBe(true)
    expect(ignored('/project/.wenlan/ai-task.md', { isDirectory: () => false })).toBe(true)
    expect(ignored('/project/a.md', { isDirectory: () => false })).toBe(false)
  })

  it('bulk scan 入队同样放行非 Markdown（ignored 之外的第二个过滤点）', async() => {
    // 时序沿用 bulk 约定：ready 前 add 进队，ready 即 flush。
    watchWith({ devMode: true, treePathExcludePatterns: PATTERNS })
    await handlers.add('/project/manage.py')
    handlers.ready()
    expect(send).toHaveBeenCalledTimes(1)
    const payload = send.mock.calls[0][1] as { type: string; changes: Array<{ type: string; change: { name: string } }> }
    expect(payload.type).toBe('batch')
    expect(payload.changes.map(c => c.change.name)).toContain('manage.py')

    const send2 = vi.fn()
    new Watcher({
      getItem: vi.fn((key: string) =>
        ({ devMode: false, treePathExcludePatterns: PATTERNS })[key as 'devMode' | 'treePathExcludePatterns']),
      getAll: vi.fn(() => ({})),
      getPreferredEol: vi.fn(() => 'lf')
    } as never).watch({ id: 2, webContents: { send: send2 } } as never, '/project2', 'dir')
    await handlers.add('/project2/manage.py')
    handlers.ready()
    const batchCalls = send2.mock.calls.filter(c => (c[1] as { type: string }).type === 'batch')
    const names = batchCalls.flatMap(c => (c[1] as { changes: Array<{ change: { name: string } }> }).changes.map(x => x.change.name))
    expect(names).not.toContain('manage.py')
  })

  it('运行期 add（ready 后）：devMode 开时代码文件也 send（修复「新建 .py 不进树」）', async() => {
    watchWith({ devMode: true, treePathExcludePatterns: PATTERNS })
    handlers.ready()
    // 内层模块级 add() 是 fire-and-forget（handler 不 await 它），落定需让出事件环。
    await handlers.add('/project/new_file.py')
    await new Promise((resolve) => setTimeout(resolve, 20))
    // ready 后的事件走逐条 send（非 batch）：md 与代码文件都应到达渲染层。
    const singleAdds = send.mock.calls.filter(c => (c[1] as { type: string })?.type === 'add')
    expect(singleAdds.length).toBeGreaterThan(0)
  })
  // devMode 关的运行期路径无须钉扎：chokidar 的 ignored 回调（用例①）此时根本
  // 不会为代码文件发出 add 事件——add() 无条件 send 的前提正是这道前置过滤。
})
