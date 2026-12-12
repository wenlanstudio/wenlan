import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { focusEditor, launchElectron } from './helpers'

// PlantUML fences are drawn locally first: the main process runs the PlantUML
// jar (`java -jar … -pipe`), so a machine with the jar and a Java 11+ draws
// offline and keeps the diagram source on the machine. Only when no usable jar
// is available does the block fall back to the public plantuml.com service —
// and then it says so, because that needs the network and hands the source to
// a third party. Both paths tag the element with `data-plantuml-engine`.

const PLANTUML_DOC = '# plantuml smoke\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n'

// A configured jar that does not exist is never silently replaced by another
// one, so seeding this path forces the public-server fallback on every machine
// (including one that does have a working jar next to the app).
const MISSING_JAR = 'D:/definitely/missing/plantuml.jar'

interface Detection {
  graphviz?: { dot?: string }
  plantuml?: { ok?: boolean; jar?: string; java?: string }
}

const tempDirs: string[] = []

/**
 * Opens the document in a throwaway profile and returns the window that holds
 * the editor. `helpers.launchWithMarkdown` cannot be used here: it waits for
 * `.editor-component` on `firstWindow()`, and the app may open a second, empty
 * window (no tab) alongside the document's — whichever one `firstWindow()`
 * happens to return, the helper would wait for an editor that never comes.
 */
const launchWithPlantumlDoc = async(
  preferences?: Record<string, unknown>
): Promise<{ app: ElectronApplication; page: Page }> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wenlan-plantuml-e2e-'))
  tempDirs.push(dir)
  const file = path.join(dir, 'note.md')
  fs.writeFileSync(file, PLANTUML_DOC, 'utf-8')

  const { app } = await launchElectron([file], { preferences })
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    for (const win of app.windows()) {
      if ((await win.locator('.editor-component').count()) > 0) return { app, page: win }
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  await app.close()
  throw new Error('no window rendered the editor within 20s')
}

test.describe('PlantUML local-first rendering', () => {
  let app: ElectronApplication | undefined

  test.afterEach(async() => {
    if (app) await app.close()
    app = undefined
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('draws with the local jar when one is available', async() => {
    const launched = await launchWithPlantumlDoc()
    app = launched.app
    const page = launched.page
    await focusEditor(page)

    // Machines without the jar / a Java 11+ have nothing to assert here; the
    // fallback path has its own test below.
    const detection = await page.evaluate(
      () => (window as unknown as { diagram: { detect: () => Promise<Detection> } }).diagram.detect()
    )
    test.skip(!detection?.plantuml?.ok, 'no local PlantUML jar / Java 11+ on this machine')

    const img = page.locator('img[data-plantuml-engine="local"]').first()
    await expect(img).toHaveCount(1, { timeout: 15000 })
    // The preview asks for SVG: vector, scales without pixelation.
    expect(await img.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/)
    // Nothing is handed to the public server when the jar draws it.
    await expect(page.locator('img[src*="plantuml.com"]')).toHaveCount(0)
  })

  test('falls back to the public server and says so when the configured jar is unusable', async() => {
    const launched = await launchWithPlantumlDoc({ plantumlJarPath: MISSING_JAR })
    app = launched.app
    const page = launched.page
    await focusEditor(page)

    const img = page.locator('img[data-plantuml-engine="remote"]').first()
    await expect(img).toHaveCount(1, { timeout: 15000 })
    // `plantuml-encoder` emits the plantuml-alphabet base64 directly with no
    // `~1` deflate prefix (the legacy pako path used `~1`).
    expect(await img.getAttribute('src')).toMatch(
      /^https:\/\/www\.plantuml\.com\/plantuml\/svg\/[A-Za-z0-9_-]+$/
    )
    // Light-touch notice: the reader learns on hover that the source left the
    // machine — never an error card.
    expect(await img.getAttribute('title')).toContain('public PlantUML server')
  })

  test('the Image page fills the three path inputs from detection, with no engine rows', async() => {
    const launched = await launchWithPlantumlDoc()
    app = launched.app

    // Same entry point as File → Preferences (menu items carry no id, so the
    // command is triggered directly).
    const [prefPage] = await Promise.all([
      app.waitForEvent('window'),
      app.evaluate(({ ipcMain }) => {
        ipcMain.emit('app-create-settings-window')
      })
    ])
    await prefPage.waitForLoadState('domcontentloaded')
    await prefPage.evaluate(() => {
      window.location.hash = '#/preference/image'
    })

    // The group carries the anchor other UI can jump to.
    const group = prefPage.locator('[data-pref-anchor="diagram-renderers"]')
    await expect(group).toHaveCount(1, { timeout: 15000 })

    // Graphviz path, PlantUML jar, PlantUML Java — the three knobs. Detection
    // goes straight into these boxes; there are no separate result entries.
    const inputs = group.locator('input')
    await expect(inputs).toHaveCount(3)
    await expect(group.locator('.engine-row')).toHaveCount(0)

    const detection = await prefPage.evaluate(
      () => (window as unknown as { diagram: { detect: () => Promise<Detection> } }).diagram.detect()
    )
    const expected = [
      detection?.graphviz?.dot ?? '',
      detection?.plantuml?.jar ?? '',
      detection?.plantuml?.java ?? ''
    ]
    await expect
      .poll(async() => {
        const values = await inputs.evaluateAll(nodes =>
          nodes.map(node => (node as HTMLInputElement).value.trim())
        )
        return expected.every((path, index) => !path || values[index] === path)
      }, { timeout: 15000 })
      .toBe(true)

    // The hints are the point of the group: they spell out what the fallback
    // costs (fonts / layout differ for Graphviz, source leaves the machine for
    // PlantUML).
    expect(await group.locator('.notes').count()).toBeGreaterThanOrEqual(2)
  })
})
