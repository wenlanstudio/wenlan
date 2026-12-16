import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 本地版云文档（cloud-docs-local）的源码契约守卫：组件挂载需要完整
 * CM6/IPC 环境，收益配不上脚手架成本——钉住最易在重构中丢失的接线
 * （与 code-file-tab.spec.ts 同风格）。行为级断言见 cloud-docs-service.spec.ts。
 */
const here = dirname(fileURLToPath(import.meta.url))
const read = (rel: string): string => readFileSync(resolve(here, '../../../src', rel), 'utf-8')

describe('云端 tab 状态全链存活（cloudId 字段）', () => {
  it('IFileState 声明 + documentStateKeys 白名单', () => {
    const files = read('shared/types/files.ts')
    expect(files).toContain('cloudId?: string')

    const help = read('renderer/src/store/help.ts')
    expect(help).toContain("'cloudId',") // createDocumentState 白名单：NEW_TAB_WITH_CONTENT 才能带上 cloudId
  })

  it('判定唯一来源：@shared/virtualDocument 导出 isCloudTab', () => {
    expect(read('shared/virtualDocument.ts')).toContain('export const isCloudTab')
  })
})

describe('editor store 分流（云端走云、磁盘走磁盘）', () => {
  const editor = read('renderer/src/store/editor.ts')

  it('FILE_SAVE：云端分支先于磁盘发送；考试卷补上保存闸', () => {
    expect(editor).toMatch(/isCloudTab\(this\.currentFile\)[\s\S]{0,120}cloudDocsApi\.saveNow\(\)/)
    // 考试卷此前无闸：会带着合成 URI 走 mt::response-file-save 写向垃圾盘路径。
    // 闸在磁盘发送之前（FILE_SAVE 动作体内按索引序断言）。
    const examGateAt = editor.indexOf('考试卷不可保存')
    const diskSendAt = editor.indexOf("'mt::response-file-save'", examGateAt)
    expect(examGateAt).toBeGreaterThan(-1)
    expect(diskSendAt).toBeGreaterThan(examGateAt)
  })

  it('FILE_SAVE_AS / EXPORT / EXPORT_PANDOC：virtual 拦截放宽云端 tab（isCloudTab 区分）', () => {
    // 三处另存为/导出闸都必须带云端豁免；MOVE_FILE_TO/RESPONSE_FOR_RENAME
    // 的闸则有意保持纯 virtual（云端 tab 在闸前已被单独分流提示）。
    const pairs = editor.match(/isVirtualDocument\(this\.currentFile\) && !isCloudTab\(this\.currentFile\)/g)
    expect(pairs?.length).toBe(3)
  })

  it('脏检查：云端 tab 恒开自动保存（不进 HANDLE_AUTO_SAVE、不跟随本地偏好）', () => {
    expect(editor).toMatch(/else if \(tab\.cloudId\) \{[\s\S]{0,200}cloudDocsApi\.scheduleSave\(id\)/)
  })

  it('CLOSE_TAB：云端脏 tab 走云文档关闭，不落磁盘保存对话框', () => {
    expect(editor).toMatch(/isCloudTab\(target\) && !target\.isSaved[\s\S]{0,80}closeCloudTab\(target\)/)
  })

  it('关窗 / 保存全部：先 flush 云端 tab，且云端 tab 不进发给主进程的清单', () => {
    expect(editor).toMatch(/cloudDocsApi\.flushCloudTabs\(true\)[\s\S]{0,200}return/)
    expect(editor).toMatch(/const cloudOk = await cloudDocsApi\.flushCloudTabs\(closeTabs\)/)
    expect(editor).toMatch(/filter\(\(file\) => !file\.cloudId && !\(file\.isSaved/)
  })

  it('mt::set-pathname：云端 tab 身份剥离（另存为后恢复磁盘语义）', () => {
    expect(editor).toMatch(/if \(tab\.cloudId\) \{\s*tab\.virtual = false\s*tab\.cloudId = undefined/)
  })

  it('顶替规则豁免：开本地文件不吞云端 tab', () => {
    expect(editor).toContain('if (currentFile && !isCloudTab(currentFile))')
  })

  it('MARK_TAB_SAVED / MARK_TAB_SAVE_FAILURE 是共用动作（磁盘监听与云端保存同路）', () => {
    expect(editor).toMatch('MARK_TAB_SAVED(tabId: string): void')
    expect(editor).toMatch("this.MARK_TAB_SAVED(tabId)") // mt::tab-saved 监听改走动作
    expect(editor).toMatch('MARK_TAB_SAVE_FAILURE(tabId: string, msg: string): void')
  })

  it('MOVE_FILE_TO / RESPONSE_FOR_RENAME：内存文档（含云端）不走本地移动/改名', () => {
    const moveGate = editor.match(/MOVE_FILE_TO[\s\S]{0,900}/)?.[0] ?? ''
    expect(moveGate).toContain('isVirtualDocument(this.currentFile)')
    const renameGate = editor.match(/RESPONSE_FOR_RENAME[\s\S]{0,900}/)?.[0] ?? ''
    expect(renameGate).toContain('isVirtualDocument(this.currentFile)')
  })
})

describe('注入与侧栏门控', () => {
  it('main.ts：模块级注入（早于 createApp）且浏览器宿主不覆盖 bridge 实现', () => {
    const main = read('renderer/src/main.ts')
    const injectAt = main.indexOf('window.cloudDocs = cloudDocsApi')
    expect(injectAt).toBeGreaterThan(-1)
    expect(injectAt).toBeLessThan(main.indexOf('createApp(Main)'))
    expect(main).toMatch(/if \(!isBrowserHost\) \{\s*window\.cloudDocs = cloudDocsApi/)
  })

  it('sideBar：宿主判定用 isBrowserHost（不再借 window.cloudDocs），云 tab 登录可见', () => {
    const sideBar = read('renderer/src/components/sideBar/index.vue')
    expect(sideBar).toContain('const browserHost = isBrowserHost')
    // 旧的宿主探测表达式必须退役（注释里的提及不算）
    expect(sideBar).not.toContain('typeof window !== \'undefined\' && !!window.cloudDocs')
    expect(sideBar).toMatch(/cloudTabVisible = computed\(\s*\(\) => browserHost \|\| \(authReady\.value && authState\.value\.loggedIn\)/)
    // 未登录时选中态回落「文件」（与 teaching 同款），防持久化 cloud 停留出空面板
    expect(sideBar).toMatch(/if \(!loggedIn && tab === 'cloud'\)/)
  })

  it('cloudTree.vue 零改动：仍只认 window.cloudDocs', () => {
    const tree = read('renderer/src/components/sideBar/cloudTree.vue')
    expect(tree).toContain('const cloud = window.cloudDocs')
  })
})

describe('登出联动', () => {
  it('accountBar：登出前先 prepareLogout（token 尚有效，保住未保存正文）', () => {
    const bar = read('renderer/src/components/accountBar/index.vue')
    const flushAt = bar.indexOf('cloudDocsApi.prepareLogout()')
    expect(flushAt).toBeGreaterThan(-1)
    expect(flushAt).toBeLessThan(bar.indexOf('window.auth.logout()'))
  })

  it('auth store：被动登出（真→假）兜底关闭云端 tab（动态 import，不拖重 auth 轻图）', () => {
    const auth = read('renderer/src/store/auth.ts')
    expect(auth).toMatch(
      /if \(state\.value\.loggedIn && !next\.loggedIn\) \{\s*void import\('@\/services\/cloudDocs'\)/
    )
    // 静态引入 cloudDocs 会连带 editor 重图（config.ts 顶层读 window.path），
    // 拖崩 auth 的轻图消费者（教学窗/单测）——auth store 不得静态 import 它。
    expect(auth).not.toMatch(/^import .*cloudDocs/m)
  })
})
