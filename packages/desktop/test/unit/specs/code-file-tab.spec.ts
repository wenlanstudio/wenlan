import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 代码文件 tab（kind='code'，CM6 视图）的源码契约守卫。
 * 组件挂载需要完整 CM6/IPC 环境，收益配不上脚手架成本——这里钉最易在重构中
 * 丢失的接线（文本断言，与 execImageResultContract 同风格）：
 *   ① kind 全链存活：IFileState → documentStateKeys（bufferedState 往返）→
 *      buffered 快照 → loadChange 外部改动回流不降级回 md；
 *   ② 守卫放行：树点击/normalizeOpenPath/watcher change/add；
 *   ③ codeFile.vue：只读默认、Compartment 切换、doc 比对后替换、
 *      updateListener→LISTEN_FOR_CONTENT_CHANGE、自动保存排除。
 */
const here = dirname(fileURLToPath(import.meta.url))
const read = (rel: string): string => readFileSync(resolve(here, '../../../src', rel), 'utf-8')

describe('代码文件 tab 契约（kind 全链 + 两处扩展名守卫放行）', () => {
  it('kind 字段全链存活：IFileState/白名单/默认值/buffered/loadChange', () => {
    const files = read('shared/types/files.ts')
    expect(files).toContain("kind?: 'md' | 'code'")

    const help = read('renderer/src/store/help.ts')
    expect(help).toContain("'kind',") // documentStateKeys 白名单
    expect(help).toMatch(/defaultFileStateWithoutId = \{\s*kind: 'md'/)

    const editor = read('renderer/src/store/editor.ts')
    expect(editor).toMatch(/interface BufferedTabState \{\s*kind\?: 'md' \| 'code'/)
    expect(editor).toContain("kind: tab.kind ?? 'md'") // 快照带 kind
    expect(editor).toContain("kind: tabForKind?.kind ?? 'md'") // 外部改动回流不降级
    expect(editor).toContain("tab.kind !== 'code'") // 代码 tab 不进自动保存
  })

  it('守卫放行：树点击/双击、normalizeOpenPath、watcher change/add', () => {
    const treeFile = read('renderer/src/components/sideBar/treeFile.vue')
    expect(treeFile).toContain('!window.fileUtils.hasCodeFileExtension(pathname)')
    expect(treeFile).toContain("!props.file.isMarkdown && !window.fileUtils.hasCodeFileExtension(props.file.pathname)")

    const markdown = read('main/filesystem/markdown.ts')
    expect(markdown).toContain('hasHtmlSlideExtension(pathname) || hasCodeFileExtension(pathname)')

    const watcher = read('main/filesystem/watcher.ts')
    expect(watcher).toContain("!isMarkdown && hasCodeFileExtension(pathname)") // change 分支
    expect(watcher).toContain('if (hasCodeFileExtension(pathname)) {') // add 分支补 data
  })

  it('preload 暴露 hasCodeFileExtension（渲染层本地副本与 common 清单一致）', () => {
    const preload = read('preload/index.ts')
    expect(preload).toContain('hasCodeFileExtension,')
    expect(preload).toContain('CODE_FILE_EXTENSIONS')
  })

  it('codeFile.vue：只读默认 + Compartment 切换 + doc 比对替换 + store 契约', () => {
    const src = read('renderer/src/components/editorWithTabs/codeFile.vue')
    // 只读默认（物化文件防误改）；两种 Compartment 形态都在
    expect(src).toContain('EditorState.readOnly.of(true)')
    expect(src).toContain('EditorView.editable.of(false)')
    expect(src).toContain('readonlyCM.reconfigure(editableExtensions())')
    // 语言按需加载 + ipynb 特判
    expect(src).toContain('LanguageDescription.matchFilename(languages, pathname)')
    expect(src).toContain(".endsWith('.ipynb')")
    // 内容流：比对后才替换（外部改动回流）；编辑写 store 契约
    expect(src).toContain('if (current !== newMarkdown)')
    expect(src).toContain('LISTEN_FOR_CONTENT_CHANGE')
    // 缩放走字号 + requestMeasure（CSS zoom 三层坐标错位老坑）
    expect(src).toContain('requestMeasure()')
    expect(src).toContain('--editor-zoom')
    // e2e 诊断钩子
    expect(src).toContain('__mt_code_view')
  })

  it('index.vue 按 kind 分流；▶ 执行通道全链在位', () => {
    const index = read('renderer/src/components/editorWithTabs/index.vue')
    expect(index).toContain("editorStore.currentFile?.kind === 'code'")
    expect(index).toContain('<code-file')
    const ipc = read('main/ipc/mdcode2run.ts')
    expect(ipc).toContain("handle('mt::mdcode2run::run-file'")
    expect(ipc).toContain('CODE_FILE_LANGS')
    const preload = read('preload/index.ts')
    expect(preload).toContain("invoke('mt::mdcode2run::run-file', opts)")
    const ipcTypes = read('shared/types/ipc.ts')
    expect(ipcTypes).toContain("'mt::mdcode2run::run-file'")
  })
})
