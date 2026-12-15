// List of all static commands that are loaded into command center.
import bus from '../bus'
import { delay, isMac } from '@/util'
import { isUpdatable } from './utils'
import getCommandDescriptionById from './descriptions'
import { t } from '../i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useTeachingStore } from '@/store/teaching'
import { useAuthStore } from '@/store/auth'
import { useEditorStore } from '@/store/editor'
import { useProjectStore } from '@/store/project'
import { isExternalAgentVisible } from '@shared/types/ai'

export { default as FileEncodingCommand } from './fileEncoding'
export { default as LineEndingCommand } from './lineEnding'
export { default as QuickOpenCommand } from './quickOpen'
export { default as SpellcheckerLanguageCommand } from './spellcheckerLanguage'
export { default as TrailingNewlineCommand } from './trailingNewline'

// Command shapes here are heterogeneous (some have `execute`, some have
// `subcommands` + `executeSubcommand`, some have `shortcut`, etc.). Mirrors
// the broad `CommandCallback = (...args: any[]) => any` style used in
// src/main/commands/index.ts.
export interface CommandSubcommand {
  id: string
  description?: string
  value?: unknown
  execute?: () => void | Promise<void>
}

export interface CommandDescriptor {
  id: string
  description?: string
  shortcut?: string[]
  subcommands?: CommandSubcommand[]
  execute?: () => void | Promise<void>
  /** 动态子命令：进入命令前异步填充 subcommands（commandPalette 支持）。 */
  run?: () => void | Promise<void>
  executeSubcommand?: (commandId: string, value?: unknown) => void | Promise<void>
  /** Optional gate: the command palette lists the command only while this returns true. */
  isVisible?: () => boolean
}

export class RootCommand {
  id: string
  description: string
  subcommands: CommandSubcommand[]
  subcommandSelectedIndex: number

  constructor(subcommands: CommandSubcommand[] = []) {
    this.id = '#'
    this.description = '#'
    this.subcommands = subcommands
    this.subcommandSelectedIndex = -1
  }

  async run(): Promise<void> {}
  async unload(): Promise<void> {}

  // Execute the command.
  async execute(): Promise<void> {
    throw new Error('Root command.')
  }
}

const focusEditorAndExecute = (fn: () => void): void => {
  setTimeout(() => bus.emit('editor-focus'), 10)
  setTimeout(() => fn(), 150)
}

const commands: CommandDescriptor[] = [
  // --------------------------------------------------------------------------
  // File

  {
    id: 'file.new-tab',
    execute: async() => {
      bus.emit('mt::new-untitled-tab', { selected: true, markdown: '' })
    }
  },
  {
    id: 'file.new-window',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::cmd-new-editor-window')
    }
  },
  {
    id: 'file.open-file',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::cmd-open-file')
    }
  },
  {
    id: 'file.open-folder',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::cmd-open-folder')
    }
  },
  {
    id: 'file.save',
    execute: async() => {
      bus.emit('mt::editor-ask-file-save')
    }
  },
  {
    id: 'file.save-as',
    execute: async() => {
      bus.emit('mt::editor-ask-file-save-as')
    }
  },
  {
    id: 'file.print',
    execute: async() => {
      await delay(50)
      bus.emit('showExportDialog', 'print')
    }
  },
  {
    id: 'file.close-tab',
    execute: async() => {
      bus.emit('mt::editor-close-tab', null)
    }
  },
  {
    id: 'file.close-window',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::cmd-close-window')
    }
  },

  {
    id: 'file.toggle-auto-save',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::cmd-toggle-autosave')
    }
  },
  {
    id: 'file.move-file',
    execute: async() => {
      bus.emit('mt::editor-move-file', null)
    }
  },
  {
    id: 'file.rename-file',
    execute: async() => {
      await delay(50)
      bus.emit('mt::editor-rename-file', null)
    }
  },
  {
    id: 'file.import-file',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::cmd-import-file')
    }
  },
  {
    id: 'file.reveal-in-sidebar',
    execute: async() => {
      // Without a pathname the side bar reveals the active file.
      bus.emit('SIDEBAR::reveal-file', null)
    }
  },
  {
    id: 'file.export-file',
    subcommands: [
      {
        id: 'file.export-file-html',
        description: 'Export as HTML',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'styledHtml')
        }
      },
      {
        id: 'file.export-file-pdf',
        description: 'Export as PDF',
        execute: async() => {
          await delay(50)
          bus.emit('showExportDialog', 'pdf')
        }
      }
    ]
  },

  // --------------------------------------------------------------------------
  // Edit

  {
    id: 'edit.undo',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('undo', 'undo'))
    }
  },
  {
    id: 'edit.redo',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('redo', 'redo'))
    }
  },
  {
    id: 'edit.duplicate',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('duplicate', 'duplicate'))
    }
  },
  {
    id: 'edit.create-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('createParagraph', 'createParagraph'))
    }
  },
  {
    id: 'edit.delete-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('deleteParagraph', 'deleteParagraph'))
    }
  },
  {
    id: 'edit.find',
    execute: async() => {
      await delay(150)
      bus.emit('find', 'find')
    }
  },
  // TODO: Find next/previous doesn't work.
  // {
  //   id: 'edit.find-next',
  //   description: 'Edit: Find Next',
  //   execute: async () => {
  //     await delay(150)
  //     bus.emit('findNext', 'findNext')
  //   }
  // }, {
  //   id: 'edit.find-previous',
  //   description: 'Edit: Find Previous',
  //   execute: async () => {
  //     await delay(150)
  //     bus.emit('findPrev', 'findPrev')
  //   }
  // },
  {
    id: 'edit.replace',
    execute: async() => {
      await delay(150)
      bus.emit('replace', 'replace')
    }
  },

  // --------------------------------------------------------------------------
  // Paragraph

  {
    id: 'paragraph.heading-1',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 1'))
    }
  },
  {
    id: 'paragraph.heading-2',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 2'))
    }
  },
  {
    id: 'paragraph.heading-3',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 3'))
    }
  },
  {
    id: 'paragraph.heading-4',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 4'))
    }
  },
  {
    id: 'paragraph.heading-5',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 5'))
    }
  },
  {
    id: 'paragraph.heading-6',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'heading 6'))
    }
  },
  {
    id: 'paragraph.upgrade-heading',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'upgrade heading'))
    }
  },
  {
    id: 'paragraph.degrade-heading',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'degrade heading'))
    }
  },
  {
    id: 'paragraph.table',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'table'))
    }
  },
  {
    id: 'paragraph.code-fence',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'pre'))
    }
  },
  {
    id: 'paragraph.quote-block',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'blockquote'))
    }
  },
  {
    id: 'paragraph.math-formula',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'mathblock'))
    }
  },
  {
    id: 'paragraph.html-block',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'html'))
    }
  },

  // --------------------------------------------------------------------------
  // Columns (`<!-- begin / split / end -->`)
  //
  // No `shortcut` on purpose: §4.5 requires auditing the key matrix against the
  // existing bindings (table.*, format.*, and the already-adjudicated Ctrl+T
  // for tables) before committing to one. Until then these are command-palette
  // only.
  //
  // Markers insert inline (§4.6): the comment is appended to the top-level
  // paragraph at the cursor, so the caret stays before it and typing continues
  // on its own line. `insert-group` also opens one empty paragraph for the
  // first column's content; `split` / `end` are meant to be run with the caret
  // at the end of the column they close.

  {
    id: 'columns.insert-group',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('columns.insert', {
        texts: ['<!-- begin -->', '']
      }))
    }
  },
  {
    id: 'columns.insert-split',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('columns.insert', {
        texts: ['<!-- split -->']
      }))
    }
  },
  {
    id: 'columns.end-group',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('columns.insert', {
        texts: ['<!-- end -->']
      }))
    }
  },
  {
    id: 'paragraph.order-list',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'ol-bullet'))
    }
  },
  {
    id: 'paragraph.bullet-list',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'ul-bullet'))
    }
  },
  {
    id: 'paragraph.task-list',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'ul-task'))
    }
  },
  {
    id: 'paragraph.loose-list-item',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'loose-list-item'))
    }
  },
  {
    id: 'paragraph.paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'paragraph'))
    }
  },
  {
    id: 'paragraph.reset-paragraph',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'reset-to-paragraph'))
    }
  },
  {
    id: 'paragraph.horizontal-line',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'hr'))
    }
  },
  {
    id: 'paragraph.front-matter',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('paragraph', 'front-matter'))
    }
  },

  // --------------------------------------------------------------------------
  // Format

  // NOTE: Focus editor to restore selection and try to apply the commmand.

  {
    id: 'format.strong',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'strong'))
    }
  },
  {
    id: 'format.emphasis',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'em'))
    }
  },
  {
    id: 'format.underline',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'u'))
    }
  },
  {
    id: 'format.highlight',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'mark'))
    }
  },
  {
    id: 'format.superscript',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'sup'))
    }
  },
  {
    id: 'format.subscript',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'sub'))
    }
  },
  {
    id: 'format.inline-code',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'inline_code'))
    }
  },
  {
    id: 'format.inline-math',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'inline_math'))
    }
  },
  {
    id: 'format.strike',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'del'))
    }
  },
  {
    id: 'format.hyperlink',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'link'))
    }
  },
  {
    id: 'format.image',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'image'))
    }
  },
  {
    id: 'format.clear-format',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('format', 'clear'))
    }
  },

  // --------------------------------------------------------------------------
  // Window

  {
    id: 'window.minimize',
    execute: async() => {
      window.electron.windowControl.minimize()
    }
  },
  {
    id: 'window.toggle-always-on-top',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::window-toggle-always-on-top')
    }
  },
  {
    id: 'window.toggle-full-screen',
    execute: async() => {
      window.electron.windowControl.toggleFullScreen()
    }
  },

  {
    id: 'file.zoom',
    shortcut: [isMac ? 'Cmd' : 'Ctrl', 'Scroll'],
    subcommands: [
      {
        id: 'file.zoom-0',
        description: '62.5%',
        value: 0.625
      },
      {
        id: 'file.zoom-1',
        description: '75%',
        value: 0.75
      },
      {
        id: 'file.zoom-2',
        description: '87.5%',
        value: 0.875
      },
      {
        id: 'file.zoom-3',
        description: '100%',
        value: 1.0
      },
      {
        id: 'file.zoom-4',
        description: '112.5%',
        value: 1.125
      },
      {
        id: 'file.zoom-5',
        description: '125%',
        value: 1.25
      },
      {
        id: 'file.zoom-6',
        description: '137.5%',
        value: 1.375
      },
      {
        id: 'file.zoom-7',
        description: '150%',
        value: 1.5
      },
      {
        id: 'file.zoom-8',
        description: '162.5%',
        value: 1.625
      },
      {
        id: 'file.zoom-9',
        description: '175%',
        value: 1.75
      },
      {
        id: 'file.zoom-10',
        description: '187.5%',
        value: 1.875
      },
      {
        id: 'file.zoom-11',
        description: '200%',
        value: 2.0
      }
    ],
    executeSubcommand: async(_, value) => {
      bus.emit('mt::window-zoom', value)
    }
  },

  // --------------------------------------------------------------------------
  // Window

  {
    id: 'window.change-theme',
    subcommands: [
      {
        id: 'window.change-theme-light',
        description: 'Cadmium Light',
        value: 'light'
      },
      {
        id: 'window.change-theme-wenlan',
        description: 'WenLan',
        value: 'wenlan'
      },
      {
        id: 'window.change-theme-dark',
        description: 'Dark',
        value: 'dark'
      },
      {
        id: 'window.change-theme-graphite',
        description: 'Graphite',
        value: 'graphite'
      },
      {
        id: 'window.change-theme-material-dark',
        description: 'Material Dark',
        value: 'material-dark'
      },
      {
        id: 'window.change-theme-one-dark',
        description: 'One Dark',
        value: 'one-dark'
      },
      {
        id: 'window.change-theme-ulysses',
        description: 'Ulysses',
        value: 'ulysses'
      }
    ],
    executeSubcommand: async(_, theme) => {
      // 命令面板选主题也直接生效：退出跟随系统，避免系统主题变化覆盖选择。
      window.electron.ipcRenderer.send('mt::set-user-preference', { theme, followSystemTheme: false })
    }
  },

  // --------------------------------------------------------------------------
  // View

  {
    id: 'view.source-code-mode',
    execute: async() => {
      const { useEditorViewStore } = await import('@/store/editorView')
      useEditorViewStore().toggleSourceMode()
    }
  },
  {
    id: 'view.typewriter-mode',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('view:toggle-view-entry', 'typewriter'))
    }
  },
  {
    id: 'view.focus-mode',
    execute: async() => {
      focusEditorAndExecute(() => bus.emit('view:toggle-view-entry', 'focus'))
    }
  },
  {
    id: 'view.toggle-sidebar',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'showSideBar')
    }
  },
  {
    id: 'view.toggle-ai-chat',
    execute: async() => {
      bus.emit('view:toggle-layout-entry', 'showAiChat')
    }
  },

  {
    id: 'view.text-direction',
    subcommands: [
      {
        id: 'view.text-direction-ltr',
        description: 'Left to Right',
        value: 'ltr'
      },
      {
        id: 'view.text-direction-rtl',
        description: 'Right to Left',
        value: 'rtl'
      }
    ],
    executeSubcommand: async(_, value) => {
      window.electron.ipcRenderer.send('mt::set-user-preference', { textDirection: value })
    }
  },

  // --------------------------------------------------------------------------
  // Wenlan

  {
    id: 'file.preferences',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::open-setting-window')
    }
  },
  {
    id: 'file.quit',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::app-try-quit')
    }
  },
  {
    id: 'docs.user-guide',
    execute: async() => {
      window.electron.shell.openExternal(
        'https://marktext.me/docs/basics'
      )
    }
  },
  {
    id: 'docs.markdown-syntax',
    execute: async() => {
      window.electron.shell.openExternal(
        'https://marktext.me/docs/markdown-syntax'
      )
    }
  },

  // --------------------------------------------------------------------------
  // Help / About（极客模式：菜单栏隐藏后的等价入口，复用菜单的 IPC 与外链）
  {
    id: 'help.about',
    execute: async() => {
      bus.emit('aboutDialog')
    }
  },
  {
    id: 'help.help-docs',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::open-help-docs', '')
    }
  },
  {
    id: 'help.website',
    execute: async() => {
      window.electron.shell.openExternal('https://wenlanstudio.cn')
    }
  },
  {
    id: 'help.changelog',
    execute: async() => {
      window.electron.shell.openExternal('https://github.com/wenlanstudio/wenlan/releases')
    }
  },
  {
    id: 'help.markdown-reference',
    execute: async() => {
      window.electron.shell.openExternal('https://marktext.me/docs/markdown-syntax')
    }
  },
  {
    id: 'help.ask-question',
    execute: async() => {
      window.electron.shell.openExternal('https://github.com/wenlanstudio/wenlan/issues')
    }
  },
  {
    id: 'help.report-bug',
    execute: async() => {
      window.electron.shell.openExternal('https://github.com/wenlanstudio/wenlan/issues/new/choose')
    }
  },
  {
    id: 'help.view-source',
    execute: async() => {
      window.electron.shell.openExternal('https://github.com/wenlanstudio/wenlan')
    }
  },
  {
    id: 'help.license',
    execute: async() => {
      window.electron.shell.openExternal('https://github.com/wenlanstudio/wenlan/blob/develop/LICENSE')
    }
  },

  // --------------------------------------------------------------------------
  // Misc

  {
    id: 'tabs.cycleForward',
    execute: async() => {
      bus.emit('mt::tabs-cycle-right')
    }
  },
  {
    id: 'tabs.cycleBackward',
    execute: async() => {
      bus.emit('mt::tabs-cycle-left')
    }
  },

  // --------------------------------------------------------------------------
  // Teaching (edu-client E5): open the publish dialog from the command palette.
  // Logged-out instances show no teaching surface (N1), so the command is both
  // hidden from the palette and inert when triggered by id.
  {
    id: 'teaching.publish',
    isVisible: () => {
      const auth = useAuthStore()
      return auth.state.loggedIn && !auth.isStudent
    },
    execute: async() => {
      const auth = useAuthStore()
      // 菜单按 id 触发时不走命令面板的 isVisible 门控，学生态在这里兜底拦下。
      if (!auth.state.loggedIn || auth.isStudent) return
      useTeachingStore().openPublish()
    }
  },
  // 课堂：状态栏入口之外的可发现路径（菜单 / 命令面板）。在课堂中则下课，
  // 否则按当前文档最近一次发布的第一个班开班；一个班都没发过就提示先发布。
  {
    id: 'teaching.classroom',
    isVisible: () => {
      const auth = useAuthStore()
      return auth.state.loggedIn && !auth.isStudent
    },
    execute: async() => {
      const auth = useAuthStore()
      if (!auth.state.loggedIn || auth.isStudent) return
      const teaching = useTeachingStore()
      if (teaching.classroom.role === 'host') {
        await teaching.endClassroom()
        return
      }
      const path = useEditorStore().currentFile?.pathname ?? ''
      const target = path ? teaching.releasesFor(path)[0] : undefined
      if (!target) {
        // 没有发布物：直接开打发布对话框，这比一句"请先发布"更省一步。
        teaching.openPublish()
        return
      }
      await teaching.startClassroom(target)
    }
  },
  // 发题控制台：只在课堂进行中可用（发题需要 host 会话，服务端也按 sessionId
  // 反查房间）。没开课就提示先开班，不去猜一个班。
  {
    id: 'teaching.quiz',
    isVisible: () => {
      const auth = useAuthStore()
      return auth.state.loggedIn && !auth.isStudent
    },
    execute: async() => {
      const auth = useAuthStore()
      if (!auth.state.loggedIn || auth.isStudent) return
      const error = useTeachingStore().openQuizConsole()
      if (error) ElMessage.warning(error)
    }
  },
  // B 方案（单交互面）：教学能力日常只在侧栏「教学」tab，账号菜单里的
  // 「打开教学客户端」已移除。这里保留一条命令面板路径，供机房快捷启动壳
  // （WindowType.TEACHING）使用——不是常驻 UI，也不构成第二个交互面。
  {
    id: 'teaching.openWindow',
    isVisible: () => useAuthStore().state.loggedIn,
    execute: async() => {
      // 菜单按 id 触发时不走命令面板的 isVisible 门控，登录态在这里兜底。
      if (!useAuthStore().state.loggedIn) return
      await window.auth.openTeaching()
    }
  },
  // E4：把当前打开的课程文档（实验副本 / 讲义笔记）还原为服务端最新发布内容。
  // 本地是作答面（回填/笔记），服务端是卷面权威——发布定格，还原 = 强制重拉覆盖。
  {
    id: 'teaching.restoreDoc',
    isVisible: () => useAuthStore().state.loggedIn,
    execute: async() => {
      if (!useAuthStore().state.loggedIn) return
      const error = await useTeachingStore().restoreCurrentDoc()
      if (error) ElMessage.warning(error)
    }
  },
  // 教学菜单的另两项（工作区打开/换位置）：极客模式下从这里触达。
  {
    id: 'teaching.workspace-open',
    isVisible: () => useAuthStore().state.loggedIn,
    execute: async() => {
      if (!useAuthStore().state.loggedIn) return
      await window.teachingWorkspace.openProjectsRoot()
    }
  },
  {
    id: 'teaching.workspace-choose',
    isVisible: () => useAuthStore().state.loggedIn,
    execute: async() => {
      if (!useAuthStore().state.loggedIn) return
      await window.teachingWorkspace.chooseProjectsRoot()
    }
  }
]

// --------------------------------------------------------------------------
// etc

// 外部 AI 桥接（external-ai-bridge.md §9 P0）：命令面板入口，run() 时探测
// 可用 agent 填子命令。学生账号 = 普通用户，创作侧入口一视同仁；
// 教学窗由 main handler 按窗口类型硬拒（§6）。
// 动态子命令用 run() 异步填充（commandPalette 支持 run → subcommands）。
{
  commands.push({
    id: 'ai.openExternal',
    async run() {
      const detections = await window.electron.ai.detectAgents()
      const available = detections.filter(d => d.available && isExternalAgentVisible(d.id))
      ;(this as unknown as { subcommands: CommandSubcommand[] }).subcommands = available.map(d => ({
        id: `ai.openExternal.${d.id}`,
        description: d.id,
        value: d.id
      }))
      if (!available.length) {
        ElMessage.warning('No external AI agent detected. Configure in preferences.json.')
      }
    },
    executeSubcommand: async(_commandId, value) => {
      const agentId = String(value ?? '')
      if (!agentId) return
      const projectStore = useProjectStore()
      const dir = projectStore.GET_ROOT_DIRECTORY()
      const res = await window.electron.ai.launchExternal(
        agentId,
        dir || '',
        projectStore.IS_WORKSPACE_ROOT()
      )
      if (!res.ok) ElMessage.warning(res.message || 'Launch failed')
    }
  })

  // P1：生成 / 更新 AI 规范文件。已有文件默认保留用户修改；manifest 版本落后时
  // 显式确认才覆盖（project-model.md §5）。
  commands.push({
    id: 'ai.generateSpec',
    execute: async() => {
      const projectStore = useProjectStore()
      const dir = projectStore.GET_ROOT_DIRECTORY()
      if (!dir || !projectStore.IS_WORKSPACE_ROOT()) {
        ElMessage.warning(t('project.workspaceRequired'))
        return
      }
      let upgrade = false
      if (projectStore.projectInfo?.specOutdated) {
        try {
          await ElMessageBox.confirm(t('project.specUpgradeMessage', {
            name: projectStore.projectInfo.name
          }), t('menu.project.updateSpec'), { type: 'warning' })
          upgrade = true
        } catch {
          return
        }
      }
      const res = await window.electron.ai.generateSpec(dir, upgrade)
      if (!res.ok) {
        ElMessage.warning(res.message || 'Generate failed')
        return
      }
      await projectStore.REFRESH_PROJECT_INFO()
      const atRoot = res.root !== dir ? ` at ${res.root}` : ''
      if (res.written.length) {
        ElMessage.success(`AI spec written${atRoot}: ${res.written.map(p => p.split(/[\\/]/).pop()).join(', ')}`)
      } else {
        ElMessage.info(`AI spec already exists${atRoot} (kept your version).`)
      }
      if (res.duplicates.length) {
        ElMessage.warning(`Old AI spec files below project root were kept: ${res.duplicates.join(', ')}`)
      }
    }
  })

  // 课程工程生命周期：仅教育账号可见；学生是普通用户但课程下发链不开放创建。
  commands.push({
    id: 'project.initCourse',
    isVisible: () => useAuthStore().isEducationUser && useProjectStore().IS_WORKSPACE_ROOT(),
    execute: async() => {
      const projectStore = useProjectStore()
      const dir = projectStore.GET_ROOT_DIRECTORY()
      if (!dir) return
      let name: string | undefined
      try {
        const answer = await ElMessageBox.prompt(t('project.initPrompt'), t('project.initTitle'), {
          inputValue: window.path.basename(dir)
        })
        name = String(answer.value || '').trim()
      } catch {
        return
      }
      const res = await window.project.initCourse(dir, { name })
      if (!res.ok) {
        ElMessage.warning(`${t('project.initFailed')}: ${res.message || ''}`)
        return
      }
      await projectStore.REFRESH_PROJECT_INFO()
      ElMessage.success(t('project.initSuccess'))
    }
  })

  commands.push({
    id: 'project.deinitCourse',
    isVisible: () =>
      useAuthStore().isEducationUser &&
      useProjectStore().IS_WORKSPACE_ROOT() &&
      Boolean(useProjectStore().projectInfo?.isCourse),
    execute: async() => {
      const projectStore = useProjectStore()
      const dir = projectStore.GET_ROOT_DIRECTORY()
      if (!dir) return
      try {
        await ElMessageBox.confirm(t('project.deinitConfirm'), t('menu.project.deinitCourse'), {
          type: 'warning'
        })
      } catch {
        return
      }
      const res = await window.project.deinitCourse(dir)
      if (!res.ok) {
        ElMessage.warning(`${t('project.deinitFailed')}: ${res.message || ''}`)
        return
      }
      await projectStore.REFRESH_PROJECT_INFO()
      ElMessage.success(t('project.deinitSuccess'))
    }
  })
}

if (isUpdatable()) {
  commands.push({
    id: 'file.check-update',
    description: getCommandDescriptionById('file.check-update'),
    execute: async() => {
      window.electron.ipcRenderer.send('mt::check-for-update')
    }
  })
}

if (isMac) {
  commands.push({
    id: 'edit.screenshot',
    execute: async() => {
      window.electron.ipcRenderer.send('mt::make-screenshot')
    }
  })
}

// Function to get commands with updated descriptions
export const getCommandsWithDescriptions = async(): Promise<CommandDescriptor[]> => {
  // Update descriptions for all commands
  const updateDescriptions = (commandList: Array<CommandDescriptor | CommandSubcommand>): void => {
    for (const item of commandList) {
      const { id } = item
      const subcommands = (item as CommandDescriptor).subcommands
      // Always update description for commands with ID, regardless of existing description
      if (id) {
        item.description = getCommandDescriptionById(id)
      }

      // Special handling for theme subcommands
      if (id === 'window.change-theme' && subcommands && Array.isArray(subcommands)) {
        for (const subcommand of subcommands) {
          const { value } = subcommand
          if (value === 'light') {
            subcommand.description = t('menu.theme.cadmiumLight')
          } else if (value === 'wenlan') {
            subcommand.description = t('menu.theme.wenlan')
          } else if (value === 'dark') {
            subcommand.description = t('menu.theme.dark')
          } else if (value === 'graphite') {
            subcommand.description = t('menu.theme.graphiteLight')
          } else if (value === 'material-dark') {
            subcommand.description = t('menu.theme.materialDark')
          } else if (value === 'one-dark') {
            subcommand.description = t('menu.theme.oneDark')
          } else if (value === 'ulysses') {
            subcommand.description = t('menu.theme.ulyssesLight')
          }
        }
      }

      // Also update other subcommands descriptions
      if (subcommands && Array.isArray(subcommands)) {
        updateDescriptions(subcommands)
      }
    }
  }

  updateDescriptions(commands)
  return commands
}

// Complete all command descriptions for initial load.
for (const item of commands) {
  const { id, description } = item
  if (id && !description) {
    item.description = getCommandDescriptionById(id)
  }
}

export default commands
