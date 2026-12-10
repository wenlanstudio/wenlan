import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import ts from 'typescript'
import { ref } from 'vue'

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
const emit = vi.hoisted(() => vi.fn())

const makeDeps = () => ({
  _defineComponent: (o: unknown) => o,
  ref,
  watch: () => {},
  nextTick: () => Promise.resolve(),
  onBeforeUnmount: () => {},
  useI18n: () => ({ t: (key: string) => key }),
  ElMessage: { success, warning },
  useProjectStore: () => ({ IS_WORKSPACE_ROOT: () => false })
})

const loadBubble = (overrides: Record<string, unknown> = {}) => {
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
    `const { _defineComponent, ref, watch, nextTick, onBeforeUnmount,
      useI18n, ElMessage, useProjectStore } = __deps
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
      }
    }
  }
  const mod = { exports: {} as Record<string, unknown> }
  const component = factory(makeDeps(), mod.exports, mod).default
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
    emit.mockReset()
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
})
