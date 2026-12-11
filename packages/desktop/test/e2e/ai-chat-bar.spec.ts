import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

/**
 * 简单轨 v0.5 真机闭环（external-ai-bridge.md §4.5 / §9 P3 验收）：
 * 选区 → 浮层意图 → 右栏流式回答（真实 provider，DEEPSEEK_API_KEY 走 env 回退）。
 * 前提：out/ 为 NODE_ENV=production 构建；env 提供 DEEPSEEK_API_KEY。
 * 产物：整窗截图存 Temp，供人工核对渲染效果。
 */
test('in-app chat: selection bubble opens right bar and streams an answer', async() => {
  test.setTimeout(180_000)
  const { app, page } = await launchWithMarkdown(
    '# ZooKeeper 部署\n\n' +
    'ZooKeeper 集群使用三个端口：2181 是客户端连接端口，2888 是 Follower 与 Leader 的数据同步端口，3888 是选举通信端口。\n',
    {
      preferences: {
        openFilesInNewWindow: false,
        autoSave: false,
        aiProvider: { enabled: true, baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }
      }
    }
  )
  try {
    // 能力标志就绪（右栏可开）。
    await expect.poll(async() =>
      page.evaluate(() => window.electron.ai.capabilities()), { timeout: 20_000 }
    ).toMatchObject({ chatAvailable: true })

    // 造真选区，浮层出现。
    const target = page.locator('.editor-component').first()
    await target.click()
    const box = await target.boundingBox()
    if (!box) throw new Error('editor has no bounding box')
    await page.mouse.move(box.x + 60, box.y + 90)
    await page.mouse.down()
    await page.mouse.move(box.x + 420, box.y + 90, { steps: 10 })
    await page.mouse.up()

    const bubble = page.locator('.ai-selection-bubble')
    await expect(bubble).toBeVisible({ timeout: 15_000 })

    // 点「Ask AI」意图按钮（站内轨）：右栏展开并流式回答。
    await bubble.getByText('Ask AI', { exact: true }).click()
    const bar = page.locator('.ai-chat-bar')
    try {
      await expect(bar).toBeVisible({ timeout: 15_000 })
    } catch (err) {
      // 诊断：右栏未开时打出渲染端双门控（preferences.aiProvider.enabled /
      // layout.aiChatAvailable）+ toast，定位断点在哪个门。
      const state = await page.evaluate(() => {
        const root = document.querySelector('#app') as
          | (Element & { __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } } })
          | null
        const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
          | { _s?: Map<string, Record<string, unknown>> }
          | undefined
        const preferences = pinia?._s?.get('preferences') as
          | { aiProvider?: unknown }
          | undefined
        const layout = pinia?._s?.get('layout') as
          | { aiChatAvailable?: boolean; showAiChat?: boolean; effectiveAiChatWidth?: number }
          | undefined
        return {
          aiProvider: preferences?.aiProvider ?? null,
          aiChatAvailable: layout?.aiChatAvailable ?? null,
          showAiChat: layout?.showAiChat ?? null,
          effectiveAiChatWidth: layout?.effectiveAiChatWidth ?? null
        }
      })
      const toasts = await page.locator('.el-message').allTextContents()
      const hidden = await bar.getAttribute('style')
      throw new Error(
        `ai-chat-bar not visible. state=${JSON.stringify(state)} ` +
        `toasts=${JSON.stringify(toasts)} barStyle=${hidden}`,
        { cause: err }
      )
    }
    await expect(bar.locator('.ai-chat-ctx')).toBeVisible()
    await expect(bar.locator('.ai-chat-msg--user')).toBeVisible({ timeout: 15_000 })

    // 流式进行中是 Stop 按钮；回答结束恢复 Send。
    await expect(bar.locator('.ai-chat-stop')).toBeVisible({ timeout: 30_000 })
    await expect(bar.locator('.ai-chat-send')).toBeVisible({ timeout: 120_000 })

    // assistant 气泡有内容（md 渲染容器）。
    const answer = bar.locator('.ai-chat-msg--assistant .ai-chat-md').first()
    await expect(answer).not.toHaveText('')

    // 截图供人工核对（md 渲染 / 芯片 / 布局）。
    await page.screenshot({ path: 'D:/md-ecosystem/Temp/ai-chat-e2e.png', fullPage: false })
    expect(app.process()).toBeTruthy()
  } finally {
    await app.close()
  }
})
