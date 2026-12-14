import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'

/**
 * `static/preference.json` is the list of known settings — `Preference.init()` deletes every
 * user key that is not in it. A preference declared only in the schema is therefore wiped on
 * each start and comes back as the schema default, so a switch added to `schema.json` alone
 * flips itself off again.
 */

const DEFAULTS_PATH = path.join(__dirname, '../../../static/preference.json')
const SCHEMA_PATH = path.join(__dirname, '../../../src/main/preferences/schema.json')

interface SchemaEntry {
  type?: string
  default?: unknown
}

const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8')) as Record<string, SchemaEntry>
const defaults = JSON.parse(fs.readFileSync(DEFAULTS_PATH, 'utf8')) as Record<string, unknown>

const typeOf = (value: unknown): string => {
  if (Array.isArray(value)) return 'array'
  if (value === null) return 'null'
  return typeof value
}

// Only the key this change adds is held to the sync rules: the file and the schema have
// drifted on their own for a while, and repairing that is not this change's business.
const KEY = 'showPandocConvert'

describe('static/preference.json stays in sync with the preference schema', () => {
  it('lists the switch this change declares, so it is not dropped on restart', () => {
    expect(defaults, `add ${KEY} to static/preference.json`).toHaveProperty(KEY)
  })

  it('gives the switch the type the schema declares', () => {
    const entry = schema[KEY]
    expect(typeOf(defaults[KEY])).toBe(entry?.type)
  })

  // The schema default is what a pruned key comes back as, and what PREFERENCES.md publishes;
  // the file holds what the first start writes. Nothing at runtime compares the two.
  it('gives the switch the value the schema calls its default', () => {
    expect(defaults[KEY]).toEqual(schema[KEY]?.default)
  })
})

describe('openFilesInNewWindow preference stays in sync', () => {
  const KEY = 'openFilesInNewWindow'

  it('is shipped in the defaults so the first start writes the intended value', () => {
    expect(defaults, `add ${KEY} to static/preference.json`).toHaveProperty(KEY)
  })

  it('has the type the schema declares', () => {
    const entry = schema[KEY]
    expect(typeOf(defaults[KEY])).toBe(entry?.type)
  })

  // #30 一文件一窗口：首启默认曾与 schema（true）相悖，把存量用户固化在 false，
  // 双击 md 落进已有窗口；1.4.7 migration 之外，静态默认也须与 schema 一致。
  it('gives the switch the value the schema calls its default (true)', () => {
    expect(defaults[KEY]).toEqual(schema[KEY]?.default)
  })
})

describe('interfaceMode preference stays in sync', () => {
  const MODE_KEY = 'interfaceMode'

  it('is shipped in the defaults so Preference.init() does not prune it', () => {
    expect(defaults, `add ${MODE_KEY} to static/preference.json`).toHaveProperty(MODE_KEY)
  })

  it('has the type the schema declares', () => {
    expect(typeOf(defaults[MODE_KEY])).toBe(schema[MODE_KEY]?.type)
  })

  it('has the value the schema calls its default (normal)', () => {
    expect(defaults[MODE_KEY]).toEqual(schema[MODE_KEY]?.default)
  })
})

describe('theme defaults stay in sync', () => {
  it('uses WenLan for first start and for the schema default', () => {
    expect(defaults.theme).toBe('wenlan')
    expect(schema.theme?.default).toBe('wenlan')
  })

  it('uses WenLan for light mode while keeping dark mode as dark', () => {
    expect(defaults.lightModeTheme).toBe('wenlan')
    expect(schema.lightModeTheme?.default).toBe('wenlan')
    expect(defaults.darkModeTheme).toBe('dark')
    expect(schema.darkModeTheme?.default).toBe('dark')
  })
})
