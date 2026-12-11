/**
 * 浏览器版设置：直接复用本地版的偏好设置页（prefComponents、store 一行不改）。
 *
 * 桌面版的设置是独立窗口；浏览器版若在同一个路由里跳到 /preference，编辑器组件
 * 会被卸载——muya 实例要重建、IPC 监听会重复注册。所以这里把设置页挂成同页浮层：
 * 第二个 Vue 实例，共享同一份 pinia 与 i18n，改动即时作用到背后仍然挂着的编辑器上。
 */
import { createApp, h, type App as VueApp } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import ElementPlus from 'element-plus'
import en from 'element-plus/es/locale/lang/en'
import pinia from '../../desktop/src/renderer/src/store'
import i18n from '../../desktop/src/renderer/src/i18n'
import routes from '../../desktop/src/renderer/src/router'
import { WEB_PREF_CATEGORIES } from '../../desktop/src/renderer/src/prefComponents/sideBar/config'
import { setPreferencesOpen } from './preferences-state'

const DEFAULT_CATEGORY = 'editor'

/**
 * 浮层根组件只放一个 router-view：设置页由路由的 /preference 记录渲染。
 * 不能直接拿 Preference 当根组件——那会渲染两层设置页（两套侧栏）。
 */
const OverlayRoot = {
  name: 'WenlanWebPreferences',
  render: () => h(RouterView)
}

let overlayApp: VueApp<Element> | null = null
let overlayHost: HTMLElement | null = null
/** 打开过程是异步的（等路由就绪）：守卫必须同步生效，否则连点两下会挂两层设置页 */
let opening = false

/** 打开设置浮层；已打开或正在打开时不做任何事 */
export async function openPreferences(category: string = DEFAULT_CATEGORY): Promise<void> {
  if (overlayApp || opening) return
  opening = true
  const target = WEB_PREF_CATEGORIES.includes(category) ? category : DEFAULT_CATEGORY

  const host = document.createElement('div')
  host.className = 'wenlan-web-preferences'

  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'wenlan-web-preferences-back'
  back.textContent = '返回编辑器'
  back.addEventListener('click', () => closePreferences())
  host.appendChild(back)

  // app.mount 会清空容器内容：设置页挂到独立的 stage 里，返回按钮留在外面
  const stage = document.createElement('div')
  host.appendChild(stage)
  document.body.appendChild(host)

  try {
    const app = createApp(OverlayRoot)
    // 记忆历史：设置是浮层，不该改地址栏（刷新后要回到编辑器，而不是停在设置里）
    const router = createRouter({ history: createMemoryHistory(), routes: routes('settings') })
    app.use(router)
    app.use(pinia)
    app.use(i18n)
    app.use(ElementPlus, { locale: en })

    await router.replace(`/preference/${target}`)
    await router.isReady()
    app.mount(stage)

    overlayApp = app
    overlayHost = host
    setPreferencesOpen(true)
  } catch (error) {
    host.remove()
    throw error
  } finally {
    opening = false
  }
}

export function closePreferences(): void {
  if (!overlayApp) return
  overlayApp.unmount()
  overlayHost?.remove()
  overlayApp = null
  overlayHost = null
  setPreferencesOpen(false)
}
