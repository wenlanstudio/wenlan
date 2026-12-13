import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { serialize } from 'node:v8'
import ts from 'typescript'
import { ref, reactive, toRaw } from 'vue'

// The desktop unit runner has no @vitejs/plugin-vue / @vue/test-utils, so
// compile the real SFC at runtime and execute its setup() with injected stubs.
// This keeps the test wired to the shipped component instead of a copy of it.
const here = dirname(fileURLToPath(import.meta.url))
const vuePath = resolve(here, '../../../src/renderer/src/components/editorWithTabs/aiSelectionBubble.vue')

const writeText = vi.hoisted(() => vi.fn())
const writeTask = vi.hoisted(() => vi.fn())
const launchExternal = vi.hoisted(() => vi.fn())
const success = vi.hoisted(() => vi.fn())
const warning = vi.hoisted(() => vi.fn())
const error = vi.hoisted(() => vi.fn())
const emit = vi.hoisted(() => vi.fn())

const makeDeps = () => ({
  _defineComponent: (o: unknown) => o,
  ref,
  computed: (fn: () => unknown) => ({ value: fn() }),
  toRaw,
  watch: () => {},
  nextTick: () => Promise.resolve(),
  onBeforeUnmount: () => {},
  useI18n: () => ({ t: (key: string) => key }),
  ElMessage: { success, warning, error },
  useProjectStore: () => ({ IS_WORKSPACE_ROOT: () => false }),
  // v0.5：站内轨依赖。默认「未启用站内问答」，外部轨（Agent 按钮）用例照旧。
  usePreferencesStore: () => ({ aiProvider: { enabled: false } }),
  useAiChatStore: () => ({
    sessions: [],
    activeSession: { id: 's1', messages: [] },
    openWithIntent: (...args: unknown[]) => openWithIntentMock(...args),
    openChat: vi.fn(),
    ask: vi.fn(),
    cancel: vi.fn()
  }),
  useLayoutStore: () => ({ windowWidth: 1280 }),
  useVocabularyStore: () => ({
    hasWord: () => false,
    add: () => null,
    addMany: () => ({ added: 0, updated: 0 })
  }),
  CANDIDATE_LIMIT: 12,
  WORD_LIMIT: 120,
  renderMiniMarkdown: (value: string) => value,
  computeAiResultPanelPosition: () => ({ x: 0, y: 0 }),
  clampBubblePanelPosition: (position: { x: number; y: number }) => position,
  clampBubblePanelSize: (size: { width: number; height: number }) => size
})

const openWithIntentMock = vi.hoisted(() => vi.fn())

const loadBubble = (
  overrides: Record<string, unknown> = {},
  depsOverrides: Record<string, unknown> = {}
) => {
  const src = readFileSync(vuePath, 'utf8')
  const { descriptor } = parse(src)
  const compiled = compileScript(descriptor, { id: 'test' })
  const noImports = compiled.content
    .split('\n')
    .filter((line) => !/^\s*import\s/.test(line))
    .join('\n')
  const js = ts.transpileModule(noImports, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  const factory = new Function(
    '__deps',
    'exports',
    'module',
    `const { _defineComponent, ref, computed, toRaw, watch, nextTick, onBeforeUnmount,
      useI18n, ElMessage, useProjectStore, usePreferencesStore, useAiChatStore,
      useLayoutStore, useVocabularyStore, CANDIDATE_LIMIT, WORD_LIMIT,
      renderMiniMarkdown, computeAiResultPanelPosition,
      clampBubblePanelPosition, clampBubblePanelSize } = __deps
    ${js}
    return module.exports`
  ) as (
    deps: Record<string, unknown>,
    exports: object,
    module: object
  ) => {
    default: {
      setup: (props: unknown, ctx: unknown) => {
        onCopy: () => Promise<void>
        run: (intent: string, customText?: string) => Promise<void>
        onIntent: (intent: string) => void
        onRootMousedown: (event: MouseEvent) => void
        previewOpen: { value: boolean }
      }
    }
  }
  const mod = { exports: {} as Record<string, unknown> }
  const component = factory({ ...makeDeps(), ...depsOverrides }, mod.exports, mod).default
  const props = {
    visible: true,
    x: 0,
    y: 0,
    selection: 'selected text',
    source: '/project/doc.md',
    dir: '/project',
    agentId: 'agent-1',
    agents: [],
    ...overrides
  }
  return component.setup(props, { expose: () => {}, emit })
}

describe('AI selection bubble "Copy" action', () => {
  beforeEach(() => {
    writeText.mockReset()
    writeTask.mockReset()
    writeTask.mockResolvedValue({ ok: true, path: '/tmp/ai-task.md' })
    launchExternal.mockReset()
    launchExternal.mockResolvedValue({ ok: true })
    success.mockReset()
    warning.mockReset()
    error.mockReset()
    emit.mockReset()
    openWithIntentMock.mockReset()
    const w = globalThis as unknown as { window: Record<string, unknown> }
    w.window.electron = {
      clipboard: { writeText },
      ai: { writeTask, launchExternal }
    }
  })

  it('copies only the selection and closes the bubble', async() => {
    await loadBubble().onCopy()

    expect(writeText).toHaveBeenCalledExactlyOnceWith('selected text')
    expect(writeTask).not.toHaveBeenCalled()
    expect(launchExternal).not.toHaveBeenCalled()
    expect(success).toHaveBeenCalledWith('ai.copied')
    expect(emit).toHaveBeenCalledWith('close')
  })

  it('does not require a workspace or agent', async() => {
    await loadBubble({ dir: '', agentId: '' }).onCopy()

    expect(writeText).toHaveBeenCalledExactlyOnceWith('selected text')
    expect(writeTask).not.toHaveBeenCalled()
    expect(launchExternal).not.toHaveBeenCalled()
  })

  it('keeps the bubble open and warns when clipboard write fails', async() => {
    writeText.mockRejectedValueOnce(new Error('denied'))

    await loadBubble().onCopy()

    expect(warning).toHaveBeenCalledWith('ai.copyFailed')
    expect(emit).not.toHaveBeenCalled()
  })

  it('passes console code block context into writeTask', async() => {
    const bubble = loadBubble({
      codeBlock: 'ls -la\nfoo',
      execContext: { line: 6, end: 9, lang: 'bash', output: 'boom' }
    })

    await bubble.run('ask')

    expect(writeTask).toHaveBeenCalledWith(expect.objectContaining({
      selection: 'selected text',
      codeBlock: 'ls -la\nfoo',
      execContext: expect.objectContaining({ line: 6, end: 9, lang: 'bash', output: 'boom' })
    }))
    expect(launchExternal).toHaveBeenCalled()
  })

  it('passes an IPC-cloneable payload even when execContext is a Vue reactive proxy (#46)', async() => {
    const execContext = reactive({ line: 6, end: 9, lang: 'bash', output: 'boom' })
    const bubble = loadBubble({ codeBlock: 'ls -la', execContext })

    await bubble.run('ask')

    const payload = writeTask.mock.calls[0][0]
    // v8.serialize 与 Electron IPC 用同一套结构化克隆：reactive Proxy 会抛
    // "could not be cloned"，正是控制台浮窗 AI 按钮静默失效的根因。
    expect(() => serialize(payload)).not.toThrow()
    expect(payload.execContext).toEqual({ line: 6, end: 9, lang: 'bash', output: 'boom' })
    expect(launchExternal).toHaveBeenCalled()
  })

  it('surfaces IPC failures instead of leaving the buttons silently dead', async() => {
    writeTask.mockRejectedValueOnce(new Error('An object could not be cloned.'))

    await loadBubble().run('ask')

    expect(error).toHaveBeenCalledWith(expect.stringContaining('An object could not be cloned.'))
    expect(launchExternal).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalledWith('close')
  })

  it('keeps translate/explain preview in the bubble and defers opening the right bar', async() => {
    const bubble = loadBubble({}, {
      usePreferencesStore: () => ({ aiProvider: { enabled: true } }),
      useAiChatStore: () => ({
        sessions: [],
        activeSession: { id: 's1', messages: [] },
        openWithIntent: (...args: unknown[]) => openWithIntentMock(...args),
        openChat: vi.fn(),
        ask: vi.fn(),
        cancel: vi.fn()
      })
    })

    bubble.onIntent('translate')

    expect(openWithIntentMock).toHaveBeenCalledWith(expect.objectContaining({
      intent: 'translate',
      label: 'ai.translate',
      openChat: false
    }))
    expect(emit).not.toHaveBeenCalledWith('close')
  })

  it('lets the custom input receive mousedown while keeping action buttons selection-safe', () => {
    const bubble = loadBubble()
    const input = document.createElement('input')
    const inputEvent = new MouseEvent('mousedown', { cancelable: true })
    input.dispatchEvent(inputEvent)

    bubble.onRootMousedown(inputEvent)
    expect(inputEvent.defaultPrevented).toBe(false)

    const button = document.createElement('button')
    const buttonEvent = new MouseEvent('mousedown', { cancelable: true })
    button.dispatchEvent(buttonEvent)

    bubble.onRootMousedown(buttonEvent)
    expect(buttonEvent.defaultPrevented).toBe(true)
  })

  it('does not prevent mousedown in preview mode so follow-up input stays focusable', () => {
    const bubble = loadBubble()
    bubble.previewOpen.value = true
    const input = document.createElement('input')
    const event = new MouseEvent('mousedown', { cancelable: true })
    input.dispatchEvent(event)

    bubble.onRootMousedown(event)

    expect(event.defaultPrevented).toBe(false)
  })
})
