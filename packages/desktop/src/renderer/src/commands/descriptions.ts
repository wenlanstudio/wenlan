import { t } from '../i18n'

const COMMAND_KEY_MAP: Record<string, string> = {
  // ============================================
  // # Application Level Commands
  // ============================================
  'mt.hide': 'commands.mt.hide',
  'mt.hide-others': 'commands.mt.hideOthers',

  // ============================================
  // # File Operations
  // ============================================
  // File creation and opening
  'file.new-window': 'commands.file.newWindow',
  'file.new-tab': 'commands.file.newTab',
  'file.open-file': 'commands.file.openFile',
  'file.open-folder': 'commands.file.openFolder',
  'file.quick-open': 'commands.file.quickOpen',
  'file.import-file': 'commands.file.importFile',
  'file.reveal-in-sidebar': 'commands.file.revealInSideBar',

  // File save and export
  'file.save': 'commands.file.save',
  'file.save-as': 'commands.file.saveAs',
  'file.export-file': 'commands.file.exportFile',
  'file.export-file.pdf': 'commands.file.exportFilePdf',

  // File management
  'file.move-file': 'commands.file.moveFile',
  'file.rename-file': 'commands.file.renameFile',
  'file.toggle-auto-save': 'commands.file.toggleAutoSave',

  // File settings
  'file.change-encoding': 'commands.file.changeEncoding',
  'file.line-ending': 'commands.file.changeLineEnding',
  'file.trailing-newline': 'commands.file.trailingNewline',
  'file.preferences': 'commands.file.preferences',

  // File operations
  'file.print': 'commands.file.print',
  'file.zoom': 'commands.file.zoom',
  'file.check-update': 'commands.file.checkUpdate',

  // File close
  'file.close': 'commands.file.closeTab',
  'file.close-tab': 'commands.file.closeTab',
  'file.close-window': 'commands.file.closeWindow',
  'file.quit': 'commands.file.quit',

  // ============================================
  // # Edit Operations
  // ============================================
  // Undo and redo
  'edit.undo': 'commands.edit.undo',
  'edit.redo': 'commands.edit.redo',

  // Clipboard operations
  'edit.cut': 'commands.edit.cut',
  'edit.copy': 'commands.edit.copy',
  'edit.paste': 'commands.edit.paste',
  'edit.copy-as-rich': 'commands.edit.copyAsRich',
  'edit.copy-as-html': 'commands.edit.copyAsHtml',
  'edit.paste-as-plaintext': 'commands.edit.pasteAsPlaintext',

  // Select and copy
  'edit.select-all': 'commands.edit.selectAll',
  'edit.duplicate': 'commands.edit.duplicate',

  // Paragraph operations
  'edit.create-paragraph': 'commands.edit.createParagraph',
  'edit.delete-paragraph': 'commands.edit.deleteParagraph',

  // Find and replace
  'edit.find': 'commands.edit.find',
  'edit.find-next': 'commands.edit.findNext',
  'edit.find-previous': 'commands.edit.findPrevious',
  'edit.replace': 'commands.edit.replace',

  // Other editing features
  'edit.screenshot': 'commands.edit.screenshot',

  // ============================================
  // # Paragraph Formatting
  // ============================================
  // Heading levels
  'paragraph.heading-1': 'commands.paragraph.heading1',
  'paragraph.heading-2': 'commands.paragraph.heading2',
  'paragraph.heading-3': 'commands.paragraph.heading3',
  'paragraph.heading-4': 'commands.paragraph.heading4',
  'paragraph.heading-5': 'commands.paragraph.heading5',
  'paragraph.heading-6': 'commands.paragraph.heading6',
  'paragraph.upgrade-heading': 'commands.paragraph.upgradeHeading',
  'paragraph.degrade-heading': 'commands.paragraph.degradeHeading',

  // Block-level elements
  'paragraph.table': 'commands.paragraph.table',
  'paragraph.code-fence': 'commands.paragraph.codeFence',
  'paragraph.quote-block': 'commands.paragraph.quoteBlock',
  'paragraph.math-block': 'commands.paragraph.mathBlock',
  'paragraph.html-block': 'commands.paragraph.htmlBlock',

  // List types
  'paragraph.order-list': 'commands.paragraph.orderList',
  'paragraph.bullet-list': 'commands.paragraph.bulletList',
  'paragraph.task-list': 'commands.paragraph.taskList',

  // ============================================
  // # Columns (`<!-- begin / split / end -->`)
  // ============================================
  'columns.insert-group': 'commands.columns.insertGroup',
  'columns.insert-split': 'commands.columns.insertSplit',
  'columns.end-group': 'commands.columns.endGroup',
  'paragraph.loose-list-item': 'commands.paragraph.looseListItem',

  // Paragraph types
  'paragraph.paragraph': 'commands.paragraph.paragraph',
  'paragraph.reset-paragraph': 'commands.paragraph.resetParagraph',

  // Separators and special elements
  'paragraph.horizontal-rule': 'commands.paragraph.horizontalRule',
  'paragraph.horizontal-line': 'commands.paragraph.horizontalLine',
  'paragraph.math-formula': 'commands.paragraph.mathFormula',
  'paragraph.front-matter': 'commands.paragraph.frontMatter',

  // ============================================
  // # Text Formatting
  // ============================================
  // Basic formatting
  'format.strong': 'commands.format.strong',
  'format.emphasis': 'commands.format.emphasis',
  'format.underline': 'commands.format.underline',
  'format.strike': 'commands.format.strike',

  // Advanced formatting
  'format.highlight': 'commands.format.highlight',
  'format.superscript': 'commands.format.superscript',
  'format.subscript': 'commands.format.subscript',

  // Inline elements
  'format.inline-code': 'commands.format.inlineCode',
  'format.inline-math': 'commands.format.inlineMath',

  // Links and media
  'format.hyperlink': 'commands.format.hyperlink',
  'format.image': 'commands.format.image',

  // Format clearing
  'format.clear-format': 'commands.format.clearFormat',

  // ============================================
  // # Window Management
  // ============================================
  // Window controls
  'window.minimize': 'commands.window.minimize',
  'window.close': 'commands.window.close',
  'window.toggle-always-on-top': 'commands.window.toggleAlwaysOnTop',
  'window.toggle-full-screen': 'commands.window.toggleFullScreen',

  // Window zoom
  'window.zoomIn': 'commands.window.zoomIn',
  'window.zoomOut': 'commands.window.zoomOut',

  // Theme settings
  'window.change-theme': 'commands.window.changeTheme',

  // ============================================
  // # View Controls
  // ============================================
  // UI toggles
  'view.toggle-sidebar': 'commands.view.toggleSidebar',
  'view.toggle-toc': 'commands.view.toggleToc',

  // Edit modes
  'view.toggle-source-code-mode': 'commands.view.toggleSourceCodeMode',
  'view.source-code-mode': 'commands.view.sourceCodeMode',
  'view.toggle-typewriter-mode': 'commands.view.toggleTypewriterMode',
  'view.typewriter-mode': 'commands.view.typewriterMode',
  'view.toggle-focus-mode': 'commands.view.toggleFocusMode',
  'view.focus-mode': 'commands.view.focusMode',

  // View features
  'view.command-palette': 'commands.view.commandPalette',
  'view.actual-size': 'commands.view.actualSize',
  'view.text-direction': 'commands.view.textDirection',

  // Developer tools
  'view.dev-reload': 'commands.view.devReload',
  'view.dev-toggle-developer-tools': 'commands.view.devToggleDeveloperTools',
  'view.toggle-dev-tools': 'commands.view.toggleDevTools',

  // Menu items
  'view.reload-images': 'commands.view.reloadImages',

  // ============================================
  // # Tab Management
  // ============================================
  // Tab switching
  'tabs.cycleBackward': 'commands.tabs.cycleBackward',
  'tabs.cycleForward': 'commands.tabs.cycleForward',
  'tabs.switchToLeft': 'commands.tabs.switchToLeft',
  'tabs.switchToRight': 'commands.tabs.switchToRight',

  // Switch tab by index
  'tabs.switchToFirst': 'commands.tabs.switchToFirst',
  'tabs.switchToSecond': 'commands.tabs.switchToSecond',
  'tabs.switchToThird': 'commands.tabs.switchToThird',
  'tabs.switchToFourth': 'commands.tabs.switchToFourth',
  'tabs.switchToFifth': 'commands.tabs.switchToFifth',
  'tabs.switchToSixth': 'commands.tabs.switchToSixth',
  'tabs.switchToSeventh': 'commands.tabs.switchToSeventh',
  'tabs.switchToEighth': 'commands.tabs.switchToEighth',
  'tabs.switchToNinth': 'commands.tabs.switchToNinth',
  'tabs.switchToTenth': 'commands.tabs.switchToTenth',

  // ============================================
  // # Documentation & Help
  // ============================================
  'docs.user-guide': 'commands.docs.userGuide',
  'docs.markdown-syntax': 'commands.docs.markdownSyntax',
  // 极客模式：菜单栏隐藏后，帮助/关于/教学 workspace 从命令面板触达。
  // 复用 menu.* / teaching.* 已有键（12 语言齐全），不新增文案。
  'help.about': 'menu.help.about',
  'help.help-docs': 'menu.help.frontmatterDocs',
  'help.docs-wenlan': 'menu.help.frontmatterWenlan',
  'help.docs-slides': 'menu.help.frontmatterSlides',
  'help.docs-coderun': 'menu.help.frontmatterCodeRun',
  'help.docs-runnable': 'menu.help.runnableLanguages',
  'help.docs-quiz': 'menu.help.frontmatterQuiz',
  'help.changelog': 'menu.help.changelog',
  'help.markdown-reference': 'menu.help.markdownReference',
  'help.ask-question': 'menu.help.askQuestion',
  'help.report-bug': 'menu.help.reportBug',
  'help.view-source': 'menu.help.viewSource',
  'help.license': 'menu.help.license',
  'teaching.workspace-open': 'teaching.workspaceOpen',
  'teaching.workspace-choose': 'teaching.workspaceChoose',

  // ============================================
  // # Table Operations（Typora 风格，仅光标在表格内时生效）
  // ============================================
  'table.insert-row-above': 'commands.table.insertRowAbove',
  'table.insert-row-below': 'commands.table.insertRowBelow',
  'table.insert-column-left': 'commands.table.insertColumnLeft',
  'table.insert-column-right': 'commands.table.insertColumnRight',
  'table.delete-row': 'commands.table.deleteRow',
  'table.delete-column': 'commands.table.deleteColumn',
  'table.move-row-up': 'commands.table.moveRowUp',
  'table.move-row-down': 'commands.table.moveRowDown',
  'table.move-column-left': 'commands.table.moveColumnLeft',
  'table.move-column-right': 'commands.table.moveColumnRight',
  'table.copy': 'commands.table.copyTable',
  'table.delete': 'commands.table.deleteTable',

  // ============================================
  // # Spell Checker
  // ============================================
  'spellchecker.switch-language': 'commands.spellchecker.switchLanguage',

  // ============================================
  // # Teaching (edu-client E5)
  // ============================================
  'teaching.publish': 'teaching.commandPublish',
  'teaching.classroom': 'teaching.commandClassroom',
  'teaching.quiz': 'teaching.commandQuiz',
  'teaching.openWindow': 'account.openTeaching',
  'ai.openExternal': 'ai.openExternal',
  'ai.generateSpec': 'ai.generateSpec'
}

/**
 * Gets the internationalized description text for the given command ID
 * @param id - Command ID, in formats such as 'file.save', 'edit.copy', etc.
 * @returns Returns the internationalized command description, or the original ID if no description is found
 */
export default (id: string): string => {
  // Re-fetch the command description on each call to support dynamic language switching
  return id in COMMAND_KEY_MAP ? t(COMMAND_KEY_MAP[id]) : id
}
