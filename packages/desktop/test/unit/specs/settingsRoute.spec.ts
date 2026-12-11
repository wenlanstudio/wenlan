/**
 * 设置窗路由映射（parseSettingsPage）：
 * 站内问答 ⚙ / 模型芯片 → 设置窗带 category+anchor 直达。
 * 此前只特判 spelling，`settings/ai` 会落到默认页——锚点也就无落点，
 * 这里锁住「category 全量映射 + 未知值回落」两个契约。
 */
import { describe, it, expect } from 'vitest'
import { parseSettingsPage } from '../../../src/renderer/src/util/settingsRoute'

describe('settings window route mapping', () => {
  it('maps every registered category from type=settings/<category>', () => {
    for (const category of [
      'general', 'editor', 'markdown', 'spelling', 'theme', 'image',
      'keybindings', 'account', 'codeexec', 'ai'
    ]) {
      expect(parseSettingsPage(`settings/${category}`)).toBe(`/preference/${category}`)
    }
  })

  it('falls back to the default page for unknown categories and missing type', () => {
    expect(parseSettingsPage('settings/nope')).toBe('/preference')
    expect(parseSettingsPage('editor')).toBe('/preference')
    expect(parseSettingsPage(undefined)).toBe('/preference')
    expect(parseSettingsPage('')).toBe('/preference')
  })

  it('is case tolerant so main-side WindowType casing never matters', () => {
    expect(parseSettingsPage('SETTINGS/AI')).toBe('/preference/ai')
  })
})
