import { createApp, type App } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import bootstrapRenderer from './bootstrap'
import axios from './axios'
import pinia from './store'
import './assets/symbolIcon'

// Element Plus instead of Element UI for Vue 3
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import en from 'element-plus/es/locale/lang/en'

// I18n translation system
import i18nPlugin from './i18n'

// something is wrong here! \/
import services from './services/index'
import routes from './router'
import Main from './Main.vue'

// 云文档数据源（cloud-docs-local §4.2）：模块级注入，早于一切组件 setup——
// cloudTree 在 setup 期一次性捕获 window.cloudDocs，持久化的 sidebarTab
// 可能让它在首帧就挂载，任何 onMounted 时机的注入都必然太晚。
// 浏览器宿主例外：web 宿主动态 import 本模块，bridge 已自带 window.cloudDocs
// （宿主协议代调），这里注入会把它覆盖成走 auth.request 的桌面实现。
import { cloudDocsApi } from './services/cloudDocs'
import { isBrowserHost } from './util'

import './assets/styles/index.css'
import './assets/styles/printService.css'
import './assets/styles/paperLens.css' // 纸面叶 A4 版式基（视图模型 §5）

// -----------------------------------------------

window.marktext = {}
bootstrapRenderer()

// -----------------------------------------------
// Be careful when changing code before this line!

// 本地版云文档（cloud-docs-local §4.2）：preload 已提供 window.auth（contextBridge
// 先于一切渲染脚本），此处同步挂上即可；业务里的 store 全在 cloudDocs 方法体内懒取。
// 浏览器宿主不注入（见文件头注释：web bridge 自带同形实现，注入即覆盖）。
if (!isBrowserHost) {
  window.cloudDocs = cloudDocsApi
}

// Create Vue app
const app: App<Element> = createApp(Main)

// Configure Element Plus with locale
app.use(ElementPlus, {
  locale: en
})

const envType = window.marktext?.env?.type as string | undefined

const router = createRouter({
  history: createWebHashHistory(),
  // it seems like something might have changed in vue-router? it uses the full "file path" instead of
  // links like /editor if we use the old createWebHistory()
  routes: routes(envType)
})

app.use(router)
app.use(pinia)
app.use(i18nPlugin)

// Configure axios globally
app.config.globalProperties.$http = axios

// Register services globally
;(services as unknown as Array<Record<string, unknown> & { name: string }>).forEach((s) => {
  app.config.globalProperties['$' + s.name] = s[s.name]
})

// Mount the app
app.mount('#app')
