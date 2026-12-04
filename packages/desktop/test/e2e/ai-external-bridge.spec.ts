import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { launchElectron, readTabFilenames } from './helpers'

/**
 * 外部 AI 桥接 P0+P1 真机闭环（external-ai-bridge.md §1 验收判据）。
 * 前提：out/ 是 NODE_ENV=production 构建的产物。
 *
 * 边界：验证浮层出现 + 任务文件 / 规范文件写盘；**不真 spawn 桌面 AI**
 * （拉 GUI 会触发系统文件关联查询，在无头沙盒里不可靠）。spawn 通道由
 * P0 定向单测覆盖（ai-external.spec.ts）。
 */
test('selection bubble appears and task/spec files are written', async() => {
  test.setTimeout(90_000)
  const directory = mkdtempSync(path.join(tmpdir(), 'wenlan-ai-e2e-'))
  const { mkdirSync } = await import('node:fs')
  mkdirSync(path.join(directory, 'doc'))
  mkdirSync(path.join(directory, 'code'))
  const docPath = path.join(directory, 'doc', '1-intro.md')
  writeFileSync(docPath, '# HDFS 入门\n\n这是一段用来选中并提问的文字。\n')

  // 只传课程根下的 md：打开目录下任一 md 时 rootDirectory 自动 re-root 到该目录
  // （issue-26-tree-root-switch.spec.ts 同款），任务文件写在课程根的 .wenlan/ 下。
  const { app, page } = await launchElectron([docPath], {
    preferences: { openFilesInNewWindow: false, autoSave: false }
  })
  try {
    await expect.poll(() => readTabFilenames(page), { timeout: 20_000 }).toContain('1-intro.md')

    // 选中正文段落：在 muya 编辑器里用 mouse drag 造真选区。
    const target = page.locator('.editor-component').first()
    await target.click()
    const box = await target.boundingBox()
    if (!box) throw new Error('editor has no bounding box')
    await page.mouse.move(box.x + 60, box.y + 90)
    await page.mouse.down()
    await page.mouse.move(box.x + 260, box.y + 90, { steps: 8 })
    await page.mouse.up()

    const bubble = page.locator('.ai-selection-bubble')
    await expect(bubble).toBeVisible({ timeout: 15_000 })
    // e2e 默认 en locale；用首个菜单按钮避开文案依赖。
    await expect(bubble.locator('.ai-bubble-btn').first()).toBeVisible()

    // P2：浮层内 agent 下拉出现，切换即写回全局默认（不触发 spawn）。
    const agentSelect = bubble.locator('.ai-bubble-agent')
    await expect(agentSelect).toBeVisible({ timeout: 15_000 })
    const usable = agentSelect.locator('option:not([disabled])')
    expect(await usable.count()).toBeGreaterThan(0)
    if ((await usable.count()) > 1) {
      const other = await usable.nth(1).getAttribute('value')
      expect(other).toBeTruthy()
      await agentSelect.selectOption(other!)
      await expect(agentSelect).toHaveValue(other!)
    }

    // 任务文件：直接走 IPC（点按钮会 spawn GUI，这里只验写盘契约）。
    const write = await page.evaluate(async(dir) =>
      window.electron.ai.writeTask({
        dir,
        intent: 'rewrite',
        selection: '这是一段用来选中并提问的文字。',
        source: `${dir}\\doc\\1-intro.md`,
        customText: ''
      }), directory)
    expect(write.ok).toBe(true)
    expect(existsSync(path.join(directory, '.wenlan', 'ai-task.md'))).toBe(true)
    const task = readFileSync(path.join(directory, '.wenlan', 'ai-task.md'), 'utf8')
    expect(task).toContain('intent: rewrite')
    expect(task).toContain('spec: AGENTS.md')

    // 规范文件：AGENTS.md + CLAUDE.md 两份。
    const spec = await page.evaluate(async(dir) =>
      window.electron.ai.generateSpec(dir), directory)
    expect(spec.ok).toBe(true)
    expect(spec.written).toContain(path.join(directory, 'AGENTS.md'))
    expect(spec.written).toContain(path.join(directory, 'CLAUDE.md'))
    expect(readFileSync(path.join(directory, 'AGENTS.md'), 'utf8')).toContain('run')
    expect(app).toBeTruthy()
  } finally {
    await app.close()
  }
})
