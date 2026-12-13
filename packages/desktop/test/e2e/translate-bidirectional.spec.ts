import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { launchWithMarkdown } from './helpers'

const shot = (name: string): string => join('D:/md-ecosystem/Temp', `translate-bidi-${name}.png`)

/** 统计字符串里的 CJK 与拉丁字母数，用于判定译文方向。 */
const scriptCount = (text: string): { cjk: number; latin: number } => {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = (text.match(/[A-Za-z]/g) || []).length
  return { cjk, latin }
}

/**
 * 双向翻译真机闭环：英文选区→中文译文，中文选区→英文译文（真实 DeepSeek provider）。
 * 前提：out/ 为 NODE_ENV=production 构建；env 提供 DEEPSEEK_API_KEY。
 */
test('translate both directions: English→Chinese and Chinese→English', async() => {
  test.setTimeout(360_000)
  const { app, page } = await launchWithMarkdown(
    '# 双向翻译测试\n\n' +
    'distributed coordination service\n\n' +
    '分布式协调服务用于管理集群配置。\n',
    {
      preferences: {
        openFilesInNewWindow: false,
        autoSave: false,
        aiProvider: { enabled: true, baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }
      }
    }
  )
  try {
    await expect.poll(() =>
      page.evaluate(() => window.electron.ai.capabilities()), { timeout: 20_000 }
    ).toMatchObject({ chatAvailable: true })

    const target = page.locator('.editor-component').first()
    await target.click()
    const box = await target.boundingBox()
    if (!box) throw new Error('editor has no bounding box')

    // 拖选第一行正文（英文短语）：y≈box.y+90。
    await page.mouse.move(box.x + 60, box.y + 90)
    await page.mouse.down()
    await page.mouse.move(box.x + 330, box.y + 90, { steps: 12 })
    await page.mouse.up()
    let bubble = page.locator('.ai-selection-bubble')
    await expect(bubble).toBeVisible({ timeout: 15_000 })
    await bubble.getByText('Translate', { exact: true }).click()
    let answer = bubble.locator('.ai-bubble-answer')
    await expect(answer).not.toHaveText('', { timeout: 180_000 })
    await expect(answer).not.toContainText('[AI error]')
    const enResult = (await answer.textContent())?.trim() || ''
    const enCount = scriptCount(enResult)
    expect(enResult.length).toBeGreaterThan(0)
    expect(enCount.cjk).toBeGreaterThan(0) // 英→中：出中文
    await page.screenshot({ path: shot('1-en-to-zh') })
    console.log(`=== EN→ZH: "${enResult}" (cjk=${enCount.cjk}, latin=${enCount.latin}) ===`)

    // 关浮窗（点结果卡标题栏的 ✕），拖选第二行正文（中文句子）：y≈box.y+140。
    await bubble.locator('.ai-bubble-result-tools .ai-bubble-icon').last().click()
    await expect(bubble).toBeHidden()
    await page.mouse.move(box.x + 60, box.y + 140)
    await page.mouse.down()
    await page.mouse.move(box.x + 400, box.y + 140, { steps: 12 })
    await page.mouse.up()
    bubble = page.locator('.ai-selection-bubble')
    await expect(bubble).toBeVisible({ timeout: 15_000 })
    await bubble.getByText('Translate', { exact: true }).click()
    answer = bubble.locator('.ai-bubble-answer')
    await expect(answer).not.toHaveText('', { timeout: 180_000 })
    await expect(answer).not.toContainText('[AI error]')
    const zhResult = (await answer.textContent())?.trim() || ''
    const zhCount = scriptCount(zhResult)
    expect(zhResult.length).toBeGreaterThan(0)
    // 中→英：出英文（拉丁字母占主导，中文字符应极少）。
    expect(zhCount.latin).toBeGreaterThan(zhCount.cjk)
    expect(zhCount.latin).toBeGreaterThan(5)
    await page.screenshot({ path: shot('2-zh-to-en') })
    console.log(`=== ZH→EN: "${zhResult}" (cjk=${zhCount.cjk}, latin=${zhCount.latin}) ===`)
  } catch (err) {
    await page.screenshot({ path: shot('FAIL') }).catch(() => {})
    throw err
  }
})
