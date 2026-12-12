import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 开发模式（devMode）契约守卫：一个偏好键管三件事（树显全部文件/多标签条/
 * 代码文件默认可编辑），OFF 前置闸门=还有打开的代码 tab 时拒绝关闭。
 * 组件挂载需要完整 Electron 环境，这里钉最易在重构中丢失的接线（文本断言，
 * 与 code-file-tab.spec 同风格）：
 *   ① 单键化：两旧键（treeShowAllFiles/codeFileEditableByDefault）退役，
 *      devMode 进 static/preference.json + 渲染层 state（SET_USER_PREFERENCE
 *      只收已声明键）+ schema；
 *   ② 迁移：启动增量修补把存量旧键 true 收编为 devMode=true；
 *   ③ OFF 闸门：DI 守卫（计数）→ setItems 拦截 + 回弹广播 → IPC 弹窗；
 *   ④ 全链：watcher 读 devMode、_doOpenTab 拒开、恢复剔除、QuickOpen 放行、
 *      树行渲染过滤、重扫事件链。
 */
const here = dirname(fileURLToPath(import.meta.url))
const read = (rel: string): string => readFileSync(resolve(here, '../../../src', rel), 'utf-8')
const readStatic = (rel: string): string => readFileSync(resolve(here, '../../../static', rel), 'utf-8')

describe('devMode 偏好单键化与迁移', () => {
  it('static/preference.json 只有 devMode，两旧键退役', () => {
    const prefs = JSON.parse(readStatic('preference.json'))
    expect(prefs.devMode).toBe(false)
    expect(prefs.treeShowAllFiles).toBeUndefined()
    expect(prefs.codeFileEditableByDefault).toBeUndefined()
  })

  it('渲染层 store：接口与 state 都声明 devMode（否则广播值被丢弃）', () => {
    const store = read('renderer/src/store/preferences.ts')
    expect(store).toContain('devMode: boolean')
    expect(store).not.toMatch(/treeShowAllFiles|codeFileEditableByDefault/)
  })

  it('main 启动迁移：旧键任一 true → devMode=true，旧键删除', () => {
    const prefs = read('main/preferences/index.ts')
    expect(prefs).toContain("this.store.get('treeShowAllFiles')")
    expect(prefs).toContain("this.store.set('devMode', true)")
    expect(prefs).toContain("this.store.delete('treeShowAllFiles')")
    expect(prefs).toContain("this.store.delete('codeFileEditableByDefault')")
  })

  it('schema 声明 devMode', () => {
    const schema = JSON.parse(read('main/preferences/schema.json'))
    expect(schema.devMode).toMatchObject({ type: 'boolean', default: false })
  })

  it('设置页渲染 devMode 条目，旧条目退役', () => {
    const general = read('renderer/src/prefComponents/general/index.vue')
    expect(general).toContain(`t('preferences.general.devMode.title')`)
    expect(general).toContain(`t('preferences.general.devMode.description')`)
    expect(general).toContain("onSelectChange('devMode', value)")
    expect(general).not.toContain('treeShowAllFiles')
    expect(general).not.toContain('codeFileEditableByDefault')
  })

  it('开发模式条目仅在极客视图渲染，标题栏 tab 条也仅极客视图 + 开发模式出现', () => {
    const general = read('renderer/src/prefComponents/general/index.vue')
    expect(general).toMatch(/<compound\s+v-if="interfaceMode === 'geek'">[\s\S]*?onSelectChange\('devMode', value\)/)

    const titleBar = read('renderer/src/components/titleBar/index.vue')
    expect(titleBar).toContain('v-if="devMode && isGeek && hasCurrentFile"')
    // 标签条与正文节点实际左边缘对齐（量测值写入 CSS 变量），右侧留窗口控件空间。
    expect(titleBar).toContain("'has-tabs': devMode && isGeek && hasCurrentFile")
    expect(titleBar).toContain('div.title.has-tabs')
    expect(titleBar).toContain('padding-left: var(--tab-left-inset, 142px)')
    expect(titleBar).toContain("setProperty('--tab-left-inset'")
    // 极客视图开发模式给标题栏铺主题底色，不是硬编码颜色。
    expect(titleBar).toMatch(/\.title-bar\.is-geek\.tabs-visible\s*\{\s*background: var\(--editorBgColor\);/)

    const graphite = read('renderer/src/assets/themes/graphite.theme.css')
    expect(graphite).toContain('.title-bar.tabs-visible {')
  })
})

describe('devMode OFF 闸门（main 侧）', () => {
  it('守卫 DI 注入 + 计数数据源', () => {
    const prefs = read('main/preferences/index.ts')
    expect(prefs).toContain('setDevModeOffGuard')
    expect(prefs).toContain('private _devModeOffGuard: (() => string[]) | null')
    // 拦截 = 剔除键 + 回弹广播（设置窗勾选框跟随广播弹回）
    expect(prefs).toContain('delete settings.devMode')
    expect(prefs).toContain("ipcMain.emit('broadcast-preferences-changed', { devMode: true })")

    const accessor = read('main/app/accessor.ts')
    expect(accessor).toContain('setDevModeOffGuard(() => this.windowManager.getOpenCodeFileTabs())')

    const wm = read('main/app/windowManager.ts')
    expect(wm).toContain('getOpenCodeFileTabs(): string[]')
  })

  it('IPC 弹窗接线（mt::set-user-preference 被拦时弹警告）', () => {
    const prefs = read('main/preferences/index.ts')
    expect(prefs).toContain('devModeBlockedCount')
    expect(prefs).toContain("t('dialog.devModeBlockedTitle')")
    expect(prefs).toMatch(/t\('dialog\.devModeBlockedMessage', \{ count: devModeBlockedCount \}\)/)
  })

  it('EditorWindow 数据源：getOpenCodeFiles 按 kind 同源判定', () => {
    const editor = read('main/windows/editor.ts')
    expect(editor).toContain('getOpenCodeFiles(): string[]')
    expect(editor).toMatch(/getOpenCodeFiles\(\): string\[\] \{[^}]*_openedFiles!\.filter\(\(p\) => hasCodeFileExtension\(p\)\)/s)
  })
})

describe('devMode 全链行为', () => {
  it('watcher：ignored/bulk scan 读 devMode；运行期 add 放行代码文件', () => {
    const watcher = read('main/filesystem/watcher.ts')
    expect(watcher).not.toContain('treeShowAllFiles')
    expect(watcher).toMatch(/getItem<boolean>\('devMode'\)/)
    // 运行期 add 的 send 门槛放宽（旧代码 send 在 isMarkdown 块内，.py 永不进树）
    expect(watcher).toContain('} else if (file.data) {')
  })

  it('_doOpenTab 拒开 + 恢复剔除（devMode 关时代码 tab 不回来）', () => {
    const editor = read('main/windows/editor.ts')
    // 拒开：树/QuickOpen 之外的旁路入口兜底
    expect(editor).toMatch(/hasCodeFileExtension\(pathname\) &&\s*\n\s*preferences\.getItem<boolean>\('devMode'\) !== true/)
    expect(editor).toContain("t('dialog.devModeOpenBlockedBody')")
    // 恢复：mt::load-state 发送前剔除（tabsToDrop 同层）
    expect(editor).toContain('Skip restored code tab with devMode off')
    expect(editor).toMatch(/const devModeOn = preferences\.getItem<boolean>\('devMode'\) === true/)
  })

  it('重扫链：跳变事件 → windowManager 驱动 → EditorWindow unwatch+watch → 渲染层整树重建', () => {
    const prefs = read('main/preferences/index.ts')
    expect(prefs).toMatch(/key === 'devMode' && value === true && this\.store\.get\('devMode'\) !== true/)
    expect(prefs).toContain("ipcMain.emit('dev-mode-enabled')")

    const wm = read('main/app/windowManager.ts')
    expect(wm).toContain("ipcMain.on('dev-mode-enabled'")
    expect(wm).toContain('rescanRootDirectoryForDevMode()')

    const editor = read('main/windows/editor.ts')
    expect(editor).toContain('rescanRootDirectoryForDevMode(): void')
    expect(editor).toContain("send('mt::rescan-project-tree', root)")

    const project = read('renderer/src/store/project.ts')
    expect(project).toContain("'mt::rescan-project-tree'")
    // 不抢侧栏开关与 tab 焦点
    expect(project).toMatch(/'mt::rescan-project-tree'[\s\S]*?activateTab: false/)
  })

  it('QuickOpen：devMode 开时默认枚举含代码扩展名（与 MARKDOWN_INCLUSIONS 去重）', () => {
    const qo = read('renderer/src/commands/quickOpen.ts')
    expect(qo).toContain('if (this._preferences.devMode)')
    expect(qo).toContain('CODE_FILE_EXTENSIONS')
    expect(qo).toContain('const covered = new Set(window.fileUtils.MARKDOWN_INCLUSIONS)')

    const preload = read('preload/index.ts')
    expect(preload).toMatch(/fileUtilsAPI = \{[\s\S]*?CODE_FILE_EXTENSIONS/)
  })

  it('树行渲染过滤：只藏不删（数据保留，翻回即现）', () => {
    const treeFolder = read('renderer/src/components/sideBar/treeFolder.vue')
    expect(treeFolder).toContain('visibleFiles')
    expect(treeFolder).toMatch(/devMode\.value \? props\.folder\.files : props\.folder\.files\.filter\(\(f\) => f\.isMarkdown\)/)
    const tree = read('renderer/src/components/sideBar/tree.vue')
    expect(tree).toContain('visibleRootFiles')
  })

  it('未保存圆点：文件树行常驻，顶部 tab 激活/hover 也保留', () => {
    const treeFile = read('renderer/src/components/sideBar/treeFile.vue')
    expect(treeFile).toContain('dirty: !!openedTab && !openedTab.isSaved')
    expect(treeFile).toContain('&.dirty::after')

    const tabs = read('renderer/src/components/editorWithTabs/tabs.vue')
    expect(tabs).toContain('& > li.unsaved {')
    expect(tabs).not.toContain('li.unsaved:not(.active)')
    expect(tabs).not.toMatch(/&:hover > \.unsaved-dot\s*\{\s*display: none/)
  })

  it('codeFile.vue：devMode 开时代码文件默认可编辑', () => {
    const src = read('renderer/src/components/editorWithTabs/codeFile.vue')
    expect(src).toContain('isEditable = ref<boolean>(preferencesStore.devMode === true)')
  })

  it('语言键：12 语言齐备（devMode 条目 + 三个弹窗键，旧键清除）', () => {
    const langs = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'nl', 'pt', 'ru', 'tr', 'zh-CN', 'zh-TW']
    for (const lang of langs) {
      const locale = JSON.parse(readFileSync(resolve(here, `../../../static/locales/${lang}.json`), 'utf-8'))
      expect(locale.preferences.general.devMode?.title, lang).toBeTruthy()
      expect(locale.preferences.general.devMode?.description, lang).toBeTruthy()
      expect(locale.dialog.devModeBlockedTitle, lang).toBeTruthy()
      expect(locale.dialog.devModeBlockedMessage, lang).toContain('{count}')
      expect(locale.dialog.devModeOpenBlockedBody, lang).toBeTruthy()
      expect(locale.preferences.general.sidebar.showAllFiles, lang).toBeUndefined()
      expect(locale.preferences.general.sidebar.codeFileEditableByDefault, lang).toBeUndefined()
    }

    const zh = JSON.parse(readFileSync(resolve(here, '../../../static/locales/zh-CN.json'), 'utf-8'))
    expect(zh.preferences.general.window.interfaceMode.normal).toBe('普通视图')
    expect(zh.preferences.general.window.interfaceMode.geek).toBe('极客视图')
    expect(zh.preferences.general.devMode.title).toBe('开发模式')

    const en = JSON.parse(readFileSync(resolve(here, '../../../static/locales/en.json'), 'utf-8'))
    expect(en.preferences.general.window.interfaceMode.normal).toBe('Normal view')
    expect(en.preferences.general.window.interfaceMode.geek).toBe('Geek view')
  })
})
