/**
 * 浏览器版文览入口：先安装网页版桥接，再加载与桌面版共用的渲染层源码。
 * 桌面版的主进程、窗口与安装流程完全不参与。
 */
import './bridge'
import { bootstrapDocument, emit, requestManualSave } from './bridge'
import { createDocument } from './documents'
import { guestMode, resetGuestDemo } from './demo-doc'
import { hostNotify, isEmbedded } from './host'
import { isPreferencesOpen } from './preferences-state'
import './web-ui.css'

const url = new URL(window.location.href)
if (!url.searchParams.has('type')) url.searchParams.set('type', 'editor')
if (!url.searchParams.has('udp')) url.searchParams.set('udp', '/web-user')
if (!url.searchParams.has('wid')) url.searchParams.set('wid', '1')
// 渲染层从 URL 读标题栏样式（tbs）：缺省会变成 null，菜单栏与「文」按钮都不渲染
if (!url.searchParams.has('tbs')) url.searchParams.set('tbs', 'custom')
window.history.replaceState(null, '', url)

const embedded = isEmbedded()

if (embedded) {
  // 嵌入文枢网页时，保存按钮、标题与「已保存」状态由文枢网页提供（ADR-29 ⑩）：
  // 文览页面只响应命令（桥接里已注册），不自己画外壳，也就不持有文枢登录凭证。
} else {
  const status = document.createElement('div')
  status.className = 'wenlan-web-status'
  status.innerHTML = guestMode()
    // 游客试玩（2026-12-17）：改动写本机草稿，角标常驻提示；保存回执仍走 .state
    ? '<span class="guest-badge">游客模式 · 改动存本机</span><span class="state"></span><button class="reset" type="button">↺ 重置示例</button>'
    : '<span class="state">未保存</span><button class="save" type="button">保存</button><button class="new" type="button">新建</button>'
  document.body.appendChild(status)

  const state = status.querySelector('.state') as HTMLSpanElement
  status.querySelector('.save')?.addEventListener('click', () => { void requestManualSave() })
  status.querySelector('.reset')?.addEventListener('click', () => resetGuestDemo())
  status.querySelector('.new')?.addEventListener('click', async () => {
    const doc = await createDocument()
    window.location.search = `?type=editor&udp=/web-user&wid=1&doc=${encodeURIComponent(doc.id)}`
  })
  window.addEventListener('wenlan-web-save-status', event => {
    const detail = (event as CustomEvent<{ state: string, detail: string }>).detail
    state.textContent = detail.state === 'saved' ? `已保存 ${detail.detail}` : detail.state === 'saving' ? '保存中…' : '保存失败'
  })
}

await import('../../desktop/src/renderer/src/main')

installShortcuts()

await bootstrapDocument(new URL(window.location.href).searchParams.get('doc'))
if (embedded) hostNotify('ready')

/**
 * 桌面版的快捷键注册在主进程（window-local shortcut + 菜单加速键），
 * 浏览器版没有主进程也没有菜单栏，这里补最小映射，走渲染层已有的监听通道。
 */
function installShortcuts(): void {
  window.addEventListener('keydown', event => {
    // 设置浮层开着时不抢键：Ctrl+S / Alt+1 之类是编辑器的，浮层里正在填表单
    if (isPreferencesOpen()) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (mod && !event.altKey && !event.shiftKey && key === 's') {
      event.preventDefault()
      emit('mt::editor-ask-file-save', null)
      return
    }
    if (mod && event.shiftKey && key === 'p') {
      event.preventDefault()
      emit('mt::show-command-palette', null)
      return
    }
    if (event.altKey && !mod && !event.shiftKey && key === '1') {
      event.preventDefault()
      emit('mt::toggle-view-layout-entry', null, 'showSideBar')
    }
  })
}
