import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The NSIS script cannot be executed here, so assert the properties that keep
// the Windows Markdown association alive across an update (#4966).
// electron-builder runs the previous version's uninstaller with `--updated`
// before it installs. Registering behind a prompt while unregistering
// unconditionally therefore left the ProgId deleted after any update answered
// "No": an "Open with" choice pinned to it pointed at nothing and Explorer's
// double-click silently did nothing.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const script = readFileSync(
  path.resolve(__dirname, '../../../build/windows/installer.nsh'),
  'utf8'
)
const builderConfig = readFileSync(
  path.resolve(__dirname, '../../../electron-builder.yml'),
  'utf8'
)
const desktopPkg = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')
) as {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

const EXTENSIONS = ['.md', '.markdown', '.mmd', '.mdown', '.mdtxt', '.mdtext', '.mdx']

const macroBody = (name: string): string => {
  const start = script.indexOf(`!macro ${name}`)
  expect(start, `the ${name} macro is missing`).toBeGreaterThan(-1)
  const end = script.indexOf('!macroend', start)
  expect(end, `the ${name} macro is not terminated`).toBeGreaterThan(start)
  return script.slice(start, end)
}

const customInstall = macroBody('customInstall')
const customUnInstall = macroBody('customUnInstall')
const preInit = macroBody('preInit')

describe('Windows Markdown file association (build/windows/installer.nsh)', () => {
  // 8ece16a9 renamed the product before 1.0.0 shipped, so there are no
  // MarkText-era UserChoice pins to preserve. What this guard still protects:
  // once shipped, the ProgId must never change again.
  it('keeps the ProgId name an existing "Open with" choice points at', () => {
    expect(script).toMatch(/!define\s+MT_PROGID\s+"Wenlan\.Document"/)
  })

  it('registers without prompting, so no answer can leave the ProgId deleted', () => {
    expect(customInstall).not.toMatch(/MessageBox/)
  })

  it('claims every Markdown extension for the ProgId', () => {
    for (const ext of EXTENSIONS) {
      expect(customInstall, `${ext} is not associated`).toContain(`"${ext}"`)
    }
    expect(customInstall).toContain('MT_PROGID')
  })

  it('offers the ProgId in the "Open with" dialog, which is what a UserChoice pins', () => {
    expect(script).toContain('OpenWithProgids')
  })

  it('quotes the executable path in every open command it writes', () => {
    const commands = script.match(/shell\\open\\command[\s\S]*?wenlan\.exe/g) ?? []
    expect(commands.length, 'no open command is written').toBeGreaterThan(0)
    for (const command of commands) {
      // Unquoted, `C:\Program Files\...\wenlan.exe "%1"` runs `C:\Program`.
      expect(command).toContain('"$INSTDIR\\wenlan.exe')
    }
  })

  it('keeps the association when the uninstaller runs as part of an update', () => {
    const guardStart = customUnInstall.search(/\$\{ifNot\}\s+\$\{isUpdated\}/)
    expect(guardStart, 'the removal is not guarded by isUpdated').toBeGreaterThan(-1)
    const guarded = customUnInstall.slice(guardStart)
    const guardEnd = guarded.search(/\$\{endIf\}/i)
    expect(guardEnd, 'the isUpdated guard is not closed').toBeGreaterThan(-1)
    const guardedBody = guarded.slice(0, guardEnd)
    expect(guardedBody).toContain('MT_PROGID')
    for (const ext of EXTENSIONS) {
      expect(guardedBody, `${ext} is unregistered outside the guard`).toContain(`"${ext}"`)
    }
  })

  it('does not delete the extension keys themselves on uninstall', () => {
    // They also hold the OpenWithProgids entries of every other Markdown
    // editor the user has installed.
    for (const ext of EXTENSIONS) {
      expect(customUnInstall, `${ext} is deleted wholesale`).not.toMatch(
        new RegExp(`DeleteRegKey[^\\n]*Classes\\\\\\${ext}"`)
      )
    }
  })
})

describe('Windows default install directory (build/windows/installer.nsh)', () => {
  it('always seeds the WenLan path instead of reusing a stale install location', () => {
    expect(preInit).toContain('D:\\Program Files\\WenLan')
    expect(preInit).toContain('$PROGRAMFILES\\WenLan')
    expect(preInit).not.toContain('ReadRegStr')
    expect(preInit.match(/WriteRegExpandStr/g)).toHaveLength(2)
  })

  it('still lets the user change the directory in the wizard', () => {
    expect(builderConfig).toMatch(/allowToChangeInstallationDirectory:\s*true/)
  })

  it('declares native-keymap as a required runtime dependency', () => {
    // The main process imports it unconditionally. Optional status let a stale
    // pnpm install state hide it from `pnpm list --prod`, so electron-builder
    // shipped an asar without it and startup died with MODULE_NOT_FOUND.
    expect(desktopPkg.dependencies?.['native-keymap']).toBe('^3.3.9')
    expect(desktopPkg.optionalDependencies?.['native-keymap']).toBeUndefined()
  })
})
