/**
 * 游客试玩（2026-12-17）：/editor/?guest=1 的内置演示稿与本地草稿。
 * 零后端：文档内容打包在构建产物里，游客的改动只写 localStorage——
 * 清浏览器数据或点「重置示例」才回到原始稿。
 */
export const GUEST_DOC_ID = 'guest-demo'
export const GUEST_DOC_TITLE = '欢迎来文览'

const GUEST_DRAFT_KEY = 'wenlan-guest-draft'

/** 行数组拼稿：演示稿里的代码围栏有反引号，模板串会闭死（本仓踩过三次的坑） */
const LINES = [
  '# 欢迎来文览',
  '',
  '这是**真的文览**，就跑在你的浏览器里。',
  '眼前这份就是一篇 Markdown——现在就可以改它，改动只存在你自己的电脑上。',
  '',
  '## ▸ 三步玩法',
  '',
  '1. 直接改这段字——**所写即所得**',
  '2. 点右下角「页」——自动分成 A4 页，页码跟上',
  '3. 点右下角「映」——全屏放映，`Esc` 退出',
  '',
  '## ▸ 每个视图都有货',
  '',
  '<!-- begin -->',
  '**左边一栏**',
  '- 点「栏」叶分屏对照',
  '- 三行注释长出两栏',
  '<!-- split -->',
  '**右边一栏**',
  '- 表格、公式、图表',
  '- 各有各的总览视图',
  '<!-- end -->',
  '',
  '| 视图 | 给你看什么 | 对齐 |',
  '| :--- | :--- | :---: |',
  '| 页 | A4 真分页，页码跟上 | ✓ |',
  '| 表 | 全文表格总览 | ✓ |',
  '| 图 | 代码型图表真矢量 | ✓ |',
  '',
  '抛物线 $y = x^2$ 的焦点在 $(0, \\tfrac{1}{4})$。',
  '',
  '```mermaid',
  'graph LR',
  'A[改这份文档] --> B[换一种视图]',
  'B --> C[放映成片]',
  '```',
  '',
  '```python',
  '# 浏览器版不运行代码——下载本地版即可点 ▶ 执行',
  'print("欢迎来文览!")',
  '```',
  '',
  '---',
  '',
  '玩好了？回 [wenlanstudio.cn](https://www.wenlanstudio.cn) 下载桌面版，把整套带回家。',
]

export const GUEST_DOC_CONTENT = LINES.join('\n')

interface GuestDraft {
  content: string
  savedAt: string
}

export function readGuestDraft(): GuestDraft | null {
  try {
    const raw = window.localStorage.getItem(GUEST_DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as GuestDraft
    return typeof parsed?.content === 'string' ? parsed : null
  } catch {
    return null
  }
}

export function writeGuestDraft(content: string): string {
  const savedAt = new Date().toISOString()
  try {
    window.localStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify({ content, savedAt }))
  } catch {
    // 隐私模式存不了就只在内存里活到刷新
  }
  return savedAt
}

/** 「↺ 重置示例」：清掉草稿回原始稿（整页重载，引导文案重新可见） */
export function resetGuestDemo(): void {
  try {
    window.localStorage.removeItem(GUEST_DRAFT_KEY)
  } finally {
    window.location.reload()
  }
}

/** 游客态判定：只有独立打开（非文枢嵌入）且 URL 带 guest 才生效 */
export function guestMode(): boolean {
  if (typeof window === 'undefined') return false
  if (window.parent !== window) return false
  return new URLSearchParams(window.location.search).has('guest')
}
