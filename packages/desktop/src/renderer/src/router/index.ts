import type { RouteRecordRaw } from 'vue-router'
// .vue extensions are explicit so TS resolves them through the *.vue module
// shim in src/types/renderer.d.ts. Vite handles extension-less imports at
// runtime, but vue-tsc needs the suffix.
import App from '@/pages/app.vue'
import Preference from '@/pages/preference.vue'
import General from '@/prefComponents/general/index.vue'
import Editor from '@/prefComponents/editor/index.vue'
import Markdown from '@/prefComponents/markdown/index.vue'
import SpellChecker from '@/prefComponents/spellchecker/index.vue'
import Theme from '@/prefComponents/theme/index.vue'
import Image from '@/prefComponents/image/index.vue'
import Keybindings from '@/prefComponents/keybindings/index.vue'
import Account from '@/prefComponents/account/index.vue'
import CodeExec from '@/prefComponents/codeexec/index.vue'
import ExternalAI from '@/prefComponents/ai/index.vue'

const parseSettingsPage = (type: string | null | undefined): string => {
  let pageUrl = '/preference'
  if (type && /\/spelling$/.test(type)) {
    pageUrl += '/spelling'
  }
  return pageUrl
}

const routes = (type: string | null | undefined): RouteRecordRaw[] => [
  {
    path: '/',
    redirect:
      type === 'editor' ? '/editor' : type === 'teaching' ? '/teaching' : parseSettingsPage(type)
  },
  {
    path: '/editor',
    component: App
  },
  {
    // D10 / ADR-22：教育版实例与通用文览复用同一套 app.vue 完整壳，
    // 不另写第二套 UI 布局。教学入口由 app.vue 按路由默认切到「教学」tab。
    path: '/teaching',
    component: App
  },
  {
    path: '/preference',
    component: Preference,
    children: [
      {
        path: '',
        component: General
      },
      {
        path: 'general',
        component: General,
        name: 'general'
      },
      {
        path: 'editor',
        component: Editor,
        name: 'editor'
      },
      {
        path: 'markdown',
        component: Markdown,
        name: 'markdown'
      },
      {
        path: 'spelling',
        component: SpellChecker,
        name: 'spelling'
      },
      {
        path: 'theme',
        component: Theme,
        name: 'theme'
      },
      {
        path: 'image',
        component: Image,
        name: 'image'
      },
      {
        path: 'keybindings',
        component: Keybindings,
        name: 'keybindings'
      },
      {
        path: 'account',
        component: Account,
        name: 'account'
      },
      {
        path: 'codeexec',
        component: CodeExec,
        name: 'codeexec'
      },
      {
        path: 'ai',
        component: ExternalAI,
        name: 'ai'
      }
    ]
  }
]

export default routes
