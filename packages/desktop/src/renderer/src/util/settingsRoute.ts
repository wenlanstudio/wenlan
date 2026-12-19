/**
 * 设置窗 URL type → 设置页路由映射。
 *
 * 主进程用 `type=settings/<category>` 打开设置窗（见 main/windows/setting.ts）；
 * 这里决定落地分区。只认已注册的 category：未知值回落默认页——无效
 * category 会让设置页挂空屏（prefComponents/sideBar 里有同款 safe
 * routeCategory 兜底，见其注释）。
 */
const SETTINGS_CATEGORIES = [
  'general',
  'editor',
  'markdown',
  'spelling',
  'theme',
  'image',
  'keybindings',
  'account',
  'page',
  'codeexec',
  'ai'
] as const

export const parseSettingsPage = (type: string | null | undefined): string => {
  // 值形态是 `settings/<category>`（WindowType.SETTINGS='settings'，无前导斜杠）。
  const match = type ? /settings\/([a-z-]+)$/i.exec(type) : null
  if (match) {
    const category = match[1].toLowerCase()
    if ((SETTINGS_CATEGORIES as readonly string[]).includes(category)) {
      return `/preference/${category}`
    }
  }
  return '/preference'
}
