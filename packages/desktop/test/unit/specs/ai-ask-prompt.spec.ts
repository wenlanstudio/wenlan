/**
 * 站内问答立场契约（CodeBuddy 式多会话后的 prompt 重构）：
 * 读者/作者/语法三视角由意图决定——解释/回答/翻译=读者立场不附规范全文，
 * 改写=作者立场附规范 + markdown 源码围栏，custom 命中语法关键词才附。
 * 根因：28KB AUTHORING-SPEC 每问必附，让模型把「先排查文览语法」当必修课
 * （选区「Follower / Leader」答非所问的直接原因）。
 */
import { describe, it, expect, vi } from 'vitest'
import path from 'path'
import os from 'os'
import type { AiAskPayload } from '../../../src/shared/types/ai'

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

const SPEC = 'SPEC-SENTINEL-1. quiz 题面语法；2. 围栏执行块写法。'
const build = async(payload: AiAskPayload) => {
  const { buildAskMessages } = await import('../../../src/main/ipc/ai')
  return buildAskMessages(payload, SPEC)
}

const buildWithConcise = async(payload: AiAskPayload, concise: boolean) => {
  const { buildAskMessages } = await import('../../../src/main/ipc/ai')
  return buildAskMessages(payload, SPEC, concise)
}

describe('chat ask stance contract', () => {
  it('reader intents (explain/ask/translate) never attach the spec', async() => {
    for (const intent of ['explain', 'ask'] as const) {
      const messages = await build({ intent, selection: 'Follower / Leader', text: '' })
      expect(messages[0].role).toBe('system')
      expect(messages[0].content).not.toContain('AUTHORING-SPEC')
      expect(messages[0].content).not.toContain('SPEC-SENTINEL')
      expect(messages[0].content).toContain('不要分析它是不是文览语法')
    }
    // 翻译用轻量反偏置：标记说明作用而非硬翻。
    const translate = await build({ intent: 'translate', selection: 'Follower / Leader', text: '' })
    expect(translate[0].content).not.toContain('SPEC-SENTINEL')
    expect(translate[0].content).toContain('明显是文览语法标记')
  })

  it('translate is symmetric: English→Chinese and Chinese→English, no Chinese-first bias', async() => {
    const en = await build({ intent: 'translate', selection: 'distributed coordination service', text: '' })
    const zh = await build({ intent: 'translate', selection: '分布式协调服务', text: '' })
    // 两条轨拿到同一条 system 指令，且同时写明两个方向。
    expect(en[0].content).toBe(zh[0].content)
    expect(en[0].content).toContain('以英文为主则译成中文')
    expect(en[0].content).toContain('以中文为主则译成英文')
    // 旧指令「把所选内容翻译成中文（若原文已是中文则译成英文）」已移除：
    // 主从句结构让模型对中文选区仍偏向译成中文。
    expect(en[0].content).not.toContain('把所选内容翻译成中文')
    // 仍是读者立场：不附规范、标记只说明作用。
    expect(en[0].content).not.toContain('SPEC-SENTINEL')
    expect(en[0].content).toContain('明显是文览语法标记')
  })

  it('explain carries the content-first instruction with fallback hint', async() => {
    const messages = await build({ intent: 'explain', selection: 'Follower / Leader', text: '' })
    expect(messages[0].content).toContain('先给结论，再分步说明')
    expect(messages[0].content).toContain('先按内容解释')
  })

  it('concise answer instruction applies to reader chat intents when enabled', async() => {
    const explain = await buildWithConcise({ intent: 'explain', selection: 'Follower', text: '' }, true)
    const ask = await buildWithConcise({ intent: 'ask', selection: 'Follower', text: '' }, true)
    const custom = await buildWithConcise({ intent: 'custom', selection: '', text: '解释一下三次握手' }, true)
    const translate = await buildWithConcise({ intent: 'translate', selection: 'hello', text: '' }, true)
    expect(explain[0].content).toContain('每次回复只给核心要点')
    expect(ask[0].content).toContain('每次回复只给核心要点')
    expect(custom[0].content).toContain('每次回复只给核心要点')
    // 翻译有固定输出契约，不吃精简回答指令
    expect(translate[0].content).not.toContain('每次回复只给核心要点')
  })

  it('concise answer instruction can be disabled globally', async() => {
    const explain = await buildWithConcise({ intent: 'explain', selection: 'Follower', text: '' }, false)
    const custom = await buildWithConcise({ intent: 'custom', selection: '', text: '解释一下三次握手' }, false)
    expect(explain[0].content).not.toContain('每次回复只给核心要点')
    expect(custom[0].content).not.toContain('每次回复只给核心要点')
  })

  it('rewrite keeps the author stance: spec attached + markdown source fence', async() => {
    const messages = await build({ intent: 'rewrite', selection: '**加粗** 文本', text: '' })
    expect(messages[0].content).toContain('AUTHORING-SPEC')
    expect(messages[0].content).toContain('SPEC-SENTINEL')
    const user = messages[messages.length - 1].content
    expect(user).toContain('选区（markdown 源码）')
    expect(user).toContain('```markdown')
  })

  it('reader selection uses a bare fence without the markdown source hint', async() => {
    const messages = await build({ intent: 'explain', selection: 'Follower / Leader', text: '' })
    const user = messages[messages.length - 1].content
    expect(user).toContain('选区（文档正文原文）')
    expect(user).not.toContain('```markdown')
  })

  it('custom routes spec only when the question hits syntax keywords', async() => {
    const syntaxQ = await build({ intent: 'custom', selection: '', text: 'quiz 围栏怎么写？' })
    expect(syntaxQ[0].content).toContain('SPEC-SENTINEL')
    const domainQ = await build({ intent: 'custom', selection: 'Follower / Leader', text: 'ZooKeeper 里这两个角色是什么关系？' })
    expect(domainQ[0].content).not.toContain('SPEC-SENTINEL')
  })

  it('history is bounded and passed through regardless of stance', async() => {
    const messages = await build({
      intent: 'explain',
      selection: '',
      text: '继续',
      history: Array.from({ length: 20 }, (_, i) => ({ role: 'user' as const, content: `q${i}` }))
    })
    // system + 最多 12 条 history + 当前 user
    expect(messages.length).toBeLessThanOrEqual(14)
  })

  it('docMeta lands in the user message as domain anchor for reader intents', async() => {
    const messages = await build({
      intent: 'explain',
      selection: 'Follower',
      text: '',
      docMeta: {
        title: '8.1 ZooKeeper 集群安装与启动',
        book: '大数据技术原理与应用',
        keywords: 'ZooKeeper, zoo.cfg, myid, zkServer, 四字命令'
      }
    })
    const user = messages[messages.length - 1].content
    expect(user).toContain('## 文档信息')
    expect(user).toContain('大数据技术原理与应用')
    expect(user).toContain('四字命令')
    expect(user.indexOf('## 文档信息')).toBeLessThan(user.indexOf('## 选区'))
    // 元数据不改变规范分档：读者立场依旧不附 spec 全文。
    expect(messages[0].content).not.toContain('SPEC-SENTINEL')
  })

  it('empty docMeta injects nothing', async() => {
    const messages = await build({ intent: 'explain', selection: 'Follower', text: '', docMeta: {} })
    expect(messages[messages.length - 1].content).not.toContain('## 文档信息')
  })

  it('followups asks for a strict JSON array and carries the last answer in history', async() => {
    const messages = await build({
      intent: 'followups',
      selection: 'Follower',
      text: '',
      history: [
        { role: 'user', content: '解释' },
        { role: 'assistant', content: 'Follower 负责与 Leader 同步数据。' }
      ]
    })
    expect(messages[0].content).toContain('严格只输出 JSON 数组')
    expect(messages[0].content).not.toContain('AUTHORING-SPEC')
    expect(messages.some(m => m.content === 'Follower 负责与 Leader 同步数据。')).toBe(true)
  })
})
