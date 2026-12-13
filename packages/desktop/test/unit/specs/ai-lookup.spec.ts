/**
 * 查词（v2 词典版）契约：prompt 必须要求严格 JSON 的「核心版」字段，
 * 解析必须按输入顺序对齐、去重、丢弃无义项结果，并如实报告缺项。
 */
import { describe, it, expect, vi } from 'vitest'
import path from 'path'
import os from 'os'

vi.mock('electron', () => ({
  app: {
    getAppPath: () => path.resolve(__dirname, '..', '..', '..'),
    isPackaged: false,
    getPath: (name: string) => name === 'userData' ? os.tmpdir() : os.homedir()
  },
  BrowserWindow: { fromWebContents: () => ({ type: 'editor' }) },
  dialog: {},
  ipcMain: { handle: vi.fn() }
}))
vi.mock('child_process', () => ({
  default: { spawn: vi.fn(), execFileSync: vi.fn() },
  spawn: vi.fn(),
  execFileSync: vi.fn()
}))
vi.mock('electron-log', () => ({
  default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))
vi.mock('keytar', () => ({
  default: { getPassword: vi.fn(async() => ''), setPassword: vi.fn(async() => {}) },
  getPassword: vi.fn(async() => ''),
  setPassword: vi.fn(async() => {})
}))

const load = async() => await import('../../../src/main/ipc/ai')

describe('dictionary lookup prompt and parsing', () => {
  it('asks for a strict JSON array with core fields only', async() => {
    const { buildLookupMessages } = await load()
    const messages = buildLookupMessages(['follower', 'leader'])
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toContain('严格只输出 JSON 数组')
    for (const field of ['word', 'phonetic', 'pos', 'senses', 'def', 'example']) {
      expect(messages[0].content).toContain(`"${field}"`)
    }
    expect(messages[0].content).toContain('中文释义')
    expect(messages[0].content).toContain('完整英文例句')
    expect(messages[0].content).not.toContain('AUTHORING-SPEC')
    const user = messages[1].content
    expect(user).toContain('["follower","leader"]')
  })

  it('injects docMeta as a domain anchor for polysemy', async() => {
    const { buildLookupMessages } = await load()
    const messages = buildLookupMessages(['follower'], {
      book: '大数据技术原理与应用', keywords: 'ZooKeeper'
    })
    expect(messages[1].content).toContain('ZooKeeper')
    expect(messages[1].content).toContain('大数据技术原理与应用')
    expect(messages[1].content.indexOf('## 文档信息')).toBeLessThan(messages[1].content.indexOf('## 待查英文词'))
  })

  it('parses a fenced response with trailing commas and prefix noise', async() => {
    const { parseLookupResponse } = await load()
    const raw = '词条如下：\n```json\n[{"word":"follower","phonetic":"/ˈfɒləʊə/","pos":"n.","senses":[{"def":"跟随者","example":"A follower replicates the leader."},],},]\n```'
    const { entries, missing } = parseLookupResponse(raw, ['follower'])
    expect(missing).toEqual([])
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ word: 'follower', phonetic: '/ˈfɒləʊə/', pos: 'n.' })
    expect(entries[0].senses[0]).toEqual({
      def: '跟随者', example: 'A follower replicates the leader.'
    })
  })

  it('aligns results to input order and reports missing words', async() => {
    const { parseLookupResponse } = await load()
    const raw = JSON.stringify([
      { word: 'LEADER', phonetic: '', pos: 'n.', senses: [{ def: '领导者', example: 'The leader sends heartbeats.' }] },
      { word: 'orphan', phonetic: '', pos: '', senses: [{ def: '', example: '' }] }
    ])
    const { entries, missing } = parseLookupResponse(raw, ['follower', 'leader', 'orphan'])
    expect(entries.map(entry => entry.word)).toEqual(['leader'])
    expect(missing).toEqual(['follower', 'orphan'])
  })

  it('deduplicates repeated words and caps senses at four', async() => {
    const { parseLookupResponse } = await load()
    const raw = JSON.stringify({
      entries: [{
        word: 'quorum', phonetic: '/ˈkwɔːrəm/', pos: 'n.',
        senses: Array.from({ length: 7 }, (_, i) => ({ def: `释义${i}`, example: `Example ${i}.` }))
      }]
    })
    const { entries, missing } = parseLookupResponse(raw, ['quorum', 'QUORUM'])
    expect(missing).toEqual([])
    expect(entries).toHaveLength(1)
    expect(entries[0].senses).toHaveLength(4)
  })

  it('returns everything as missing when the response is not JSON', async() => {
    const { parseLookupResponse } = await load()
    const { entries, missing } = parseLookupResponse('抱歉，我无法完成该请求。', ['follower', 'leader'])
    expect(entries).toEqual([])
    expect(missing).toEqual(['follower', 'leader'])
  })
})
