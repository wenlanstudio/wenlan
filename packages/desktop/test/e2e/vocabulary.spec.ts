import { expect, test } from '@playwright/test'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'
import { getElectronPath, launchWithMarkdown } from './helpers'

const shot = (name: string): string => join('D:/md-ecosystem/Temp', `vocab-e2e-${name}.png`)
const projectRoot = resolve(__dirname, '../..')
const STORAGE_KEY = 'wenlan-vocabulary-v2'
const LEGACY_KEY = 'wenlan-vocabulary-v1'

/**
 * 生词本 v2（词典版）真机闭环，全部走真实 provider：
 *   英文选区 → 查词 → 结构化词条 → ☆ 收藏 → 右栏词典列表 → 闪卡复习 → 重启持久化；
 *   中文选区 → 翻译 → 从英文译文里多选单词 → 一次批量查词 → 全部收藏。
 * 前提：out/ 为 NODE_ENV=production 构建；env 提供 DEEPSEEK_API_KEY。
 */
test('vocabulary: dictionary lookup, batch collect, review and persist', async() => {
  test.setTimeout(420_000)
  const markdown =
    '# ZooKeeper 入门\n\n' +
    'ZooKeeper is a distributed coordination service for distributed applications.\n\n' +
    'Follower handles the synchronization between Leader and other nodes.\n\n' +
    '分布式协调服务用于管理集群配置。\n'
  const preferences = {
    openFilesInNewWindow: false,
    autoSave: false,
    aiProvider: { enabled: true, baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }
  }
  const { app, page, filePath } = await launchWithMarkdown(markdown, { preferences })
  const userDataDir = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  try {
    await expect.poll(() =>
      page.evaluate(() => window.electron.ai.capabilities()), { timeout: 20_000 }
    ).toMatchObject({ chatAvailable: true })

    // ---- 英文选区 → 查词 ---------------------------------------------------
    const target = page.locator('.editor-component').first()
    await target.click()
    const box = await target.boundingBox()
    if (!box) throw new Error('editor has no bounding box')
    const lineY = box.y + 90
    await page.mouse.move(box.x + 120, lineY)
    await page.mouse.down()
    await page.mouse.move(box.x + 470, lineY, { steps: 12 })
    await page.mouse.up()

    const bubble = page.locator('.ai-selection-bubble')
    await expect(bubble).toBeVisible({ timeout: 15_000 })
    await bubble.getByRole('button', { name: 'Look up', exact: true }).click()

    // 整句选区不能当一个词查：先出候选 chips，点选一个词再查。
    const selectionChips = bubble.locator('.ai-bubble-chip')
    await expect(selectionChips.first()).toBeVisible({ timeout: 15_000 })
    const picked = (await selectionChips.first().textContent())?.replace(/^[+\s]+/, '').trim() || ''
    expect(picked.length).toBeGreaterThan(0)
    await selectionChips.first().click()
    await bubble.locator('.ai-bubble-lookup-btn').click()

    const dict = bubble.locator('.ai-bubble-dict-entry')
    await expect(dict.first()).toBeVisible({ timeout: 180_000 })
    await expect(dict.first().locator('.ai-bubble-dict-word')).toHaveText(new RegExp(picked, 'i'))
    await expect(dict.first().locator('.ai-bubble-dict-def').first()).not.toHaveText('')
    await expect(dict.first().locator('.ai-bubble-dict-example').first()).not.toHaveText('')
    await expect(bubble.locator('.ai-bubble-followups')).toBeHidden()
    await page.screenshot({ path: shot('1-lookup') })

    await dict.first().locator('.ai-bubble-dict-save').click()
    await expect(dict.first().locator('.ai-bubble-dict-save')).toHaveClass(/ai-bubble-icon--saved/)
    const readStore = () => page.evaluate((key: string) => {
      const raw = localStorage.getItem(key)
      if (!raw) return { count: 0, mastery: -1, senses: 0 }
      try {
        const entries = JSON.parse(raw).entries || []
        return {
          count: entries.length,
          mastery: entries[0]?.mastery ?? -1,
          senses: entries[0]?.senses?.length ?? 0
        }
      } catch {
        return { count: -1, mastery: -1, senses: -1 }
      }
    }, STORAGE_KEY)
    await expect.poll(readStore, { timeout: 10_000 }).toMatchObject({ count: 1, senses: expect.any(Number) })
    expect(await page.evaluate((key: string) => localStorage.getItem(key), LEGACY_KEY)).toBeNull()

    // 关浮窗 → 右栏生词本。
    await bubble.locator('.ai-bubble-result-tools .ai-bubble-icon').last().click()
    await page.locator('.frameless-titlebar-sidebar').click()
    const aiBar = page.locator('.ai-chat-bar')
    await expect(aiBar).toBeVisible({ timeout: 15_000 })
    await aiBar.locator('.ai-chat-actions .ai-chat-icon').first().click()
    const vocab = page.locator('.vocab-bar')
    await expect(vocab).toBeVisible({ timeout: 15_000 })
    await expect(aiBar).toBeHidden()

    const rows = vocab.locator('.vocab-row')
    await expect(rows).toHaveCount(1)
    const word = (await rows.first().locator('.vocab-word').textContent())?.trim() || ''
    expect(word.toLowerCase()).toContain(picked.toLowerCase())
    const trans = (await rows.first().locator('.vocab-translation').textContent())?.trim() || ''
    expect(trans.length).toBeGreaterThan(0)
    await rows.first().locator('.vocab-word').click()
    await expect(rows.first().locator('.vocab-senses')).toBeVisible()
    await expect(rows.first().locator('.vocab-sense').first()).toContainText(trans)
    await page.screenshot({ path: shot('2-panel') })

    // ---- 闪卡复习 ---------------------------------------------------------
    await vocab.getByRole('button', { name: 'Start review' }).click()
    const reviewAll = vocab.getByRole('button', { name: 'Review all' })
    if (await reviewAll.count()) await reviewAll.click()
    await expect(vocab.locator('.vocab-card')).toBeVisible({ timeout: 10_000 })
    await expect(vocab.locator('.vocab-card-face')).toHaveText(word)
    await vocab.locator('.vocab-card').click()
    await expect(vocab.locator('.vocab-card-sense').first()).toBeVisible()
    await expect(vocab.locator('.vocab-card-back')).toContainText(trans)
    await page.screenshot({ path: shot('3-flip') })
    await page.keyboard.press('3')
    await expect(vocab.locator('.vocab-review-head')).toBeHidden({ timeout: 15_000 })
    await expect(vocab.locator('.vocab-mastery--1')).toHaveCount(1)
    await expect.poll(readStore, { timeout: 10_000 }).toMatchObject({ count: 1, mastery: 1 })

    // ---- 中文选区 → 翻译 → 英文词多选 → 一次批量查词 ---------------------
    const zhLine = page.locator('.editor-component').getByText('分布式协调服务用于管理集群配置。', { exact: true })
    await zhLine.click()
    await page.keyboard.press('Home')
    await page.keyboard.down('Shift')
    await page.keyboard.press('End')
    await page.keyboard.up('Shift')
    await expect(bubble).toBeVisible({ timeout: 15_000 })
    await bubble.getByRole('button', { name: 'Look up', exact: true }).click()
    const answer = bubble.locator('.ai-bubble-answer')
    await expect(answer).not.toHaveText('', { timeout: 180_000 })
    await expect(answer).not.toContainText('[AI error]')
    // 追问建议只在流式收尾后生成——等它出现再数候选词，避免读到半帧译文。
    await expect(bubble.locator('.ai-bubble-followup').first()).toBeVisible({ timeout: 180_000 })
    const chips = bubble.locator('.ai-bubble-chip')
    await expect(chips.first()).toBeVisible({ timeout: 15_000 })
    const chipCount = Math.min(await chips.count(), 3)
    expect(chipCount).toBeGreaterThanOrEqual(2)
    await chips.nth(0).click()
    await chips.nth(1).click()
    await bubble.locator('.ai-bubble-lookup-btn').click()
    await expect(bubble.locator('.ai-bubble-dict-entry').first()).toBeVisible({ timeout: 180_000 })
    const looked = await bubble.locator('.ai-bubble-dict-entry').count()
    expect(looked).toBeGreaterThanOrEqual(2)
    await page.screenshot({ path: shot('4-batch') })
    await bubble.locator('.ai-bubble-icon--vocab').click()
    await expect.poll(readStore, { timeout: 10_000 }).toMatchObject({ count: 1 + looked })

    // ---- 真重启：词条与掌握度原样恢复 -------------------------------------
    await app.close()
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env.ELECTRON_RUN_AS_NODE
    const app2 = await _electron.launch({
      executablePath: getElectronPath(),
      args: [projectRoot, '--user-data-dir', userDataDir, filePath],
      cwd: projectRoot,
      env,
      timeout: 30_000
    })
    try {
      const page2 = await app2.firstWindow()
      await page2.waitForLoadState('domcontentloaded')
      await expect.poll(() =>
        page2.evaluate((key: string) => {
          const raw = localStorage.getItem(key)
          if (!raw) return { count: 0, mastery: -1 }
          try {
            const entries = JSON.parse(raw).entries || []
            return { count: entries.length, mastery: entries[0]?.mastery ?? -1 }
          } catch {
            return { count: -1, mastery: -1 }
          }
        }, STORAGE_KEY), { timeout: 20_000 }
      ).toEqual({ count: 1 + looked, mastery: 1 })
      await page.screenshot({ path: shot('5-restart') }).catch(() => {})
    } finally {
      await app2.close()
    }
  } catch (err) {
    await page.screenshot({ path: shot('FAIL') }).catch(() => {})
    throw err
  }
})
