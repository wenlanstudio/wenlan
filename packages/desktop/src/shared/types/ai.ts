/** 外部 AI 桥接契约（external-ai-bridge.md §4.4 / §5）。 */

import type { DictionaryDefinition } from './vocabulary'

export interface ExternalAgent {
  id: string
  label: string
  /** 可执行文件路径；留空表示未探测到、未手填。 */
  command: string
  /** 参数模板；`{dir}` 替换为工作目录。 */
  args: string[]
  enabled: boolean
}

/**
 * 默认外部 AI 列表。main 探测、Pinia store 与设置页共用这一份，
 * 避免 preference schema / store / IPC 三处硬编码漂移导致列表空白。
 */
export const DEFAULT_AGENTS: ExternalAgent[] = [
  // ZCode 桌面版认 --open-workspace <dir>，裸位置参数会被当成「打开文件」。
  { id: 'zcode', label: 'ZCode', command: '', args: ['--open-workspace', '{dir}'], enabled: true },
  { id: 'dsh', label: 'DeepSeek Harness', command: '', args: ['{dir}'], enabled: true },
  { id: 'codebuddy', label: 'CodeBuddy CN', command: '', args: ['{dir}'], enabled: true }
]

/**
 * UI 层对外暴露的外部 agent 白名单。
 *
 * 文览当前真正接通的只有 ZCode；其余 agent 的配置与探测逻辑保留不动，
 * 仅在设置页、AI 选区浮窗、命令面板等入口隐藏。将来要放开某个 agent，
 * 把它加回本数组即可，无需迁移偏好数据。
 */
export const VISIBLE_EXTERNAL_AGENT_IDS: string[] = ['zcode']

/** 该 id 是否允许在 UI 入口暴露。 */
export const isExternalAgentVisible = (id: string): boolean =>
  VISIBLE_EXTERNAL_AGENT_IDS.includes(id)

export interface ExternalAgentDetection {
  id: string
  command: string
  available: boolean
  /** 探测来源：用户手填 / 安装目录 / 注册表 / PATH / 无。 */
  source: 'configured' | 'install-dir' | 'registry' | 'path' | 'none'
}

export interface AiLaunchResult {
  ok: boolean
  message?: string
}

/** 选区浮动菜单的意图（external-ai-bridge.md §4.1）。v0.5 加 translate，v2 加 lookup。 */
export type AiTaskIntent = 'ask' | 'rewrite' | 'explain' | 'translate' | 'lookup' | 'custom'

/** 站内问答意图：只影响 system prompt 的指令，不落任务文件（§4.5 v0.5）。 */
export type AiChatIntent = 'ask' | 'rewrite' | 'explain' | 'translate' | 'lookup' | 'custom' | 'followups'

/** 选区所属文档的 front-matter 元数据（读者立场的领域锚点）。 */
export interface AiDocMeta {
  title?: string
  subtitle?: string
  book?: string
  keywords?: string
}

/** 站内问答请求（renderer → main）。上下文 P0=选区 + 文档元数据，不带全文/目录树。 */
export interface AiAskPayload {
  text?: string
  selection?: string
  source?: string
  intent?: AiChatIntent
  /** 多轮：渲染端维护的最近 N 轮（内存态，不持久化）。 */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
  /** 选区所在文档的 front-matter（有则注入「文档信息」，让读者解读有领域锚点）。 */
  docMeta?: AiDocMeta
}

/** 站内问答发起结果：main 校验后回 requestId，随后逐帧推 chunk。 */
export interface AiAskResult {
  ok: boolean
  requestId?: string
  message?: string
}

/**
 * 查词请求（renderer → main）：一次可批量查多个英文词。
 * 与 ask 不同，查词要求严格 JSON 结构化输出，走非流式 invoke，不落会话。
 */
export interface AiLookupPayload {
  /** 待查英文词/短语；renderer 已去重、限长，≤12 个。 */
  words: string[]
  /** 选区所在文档的 front-matter：多义词取义的领域锚点。 */
  docMeta?: AiDocMeta
}

/** 查词结果：按输入顺序返回，缺项单独列出以便 renderer 提示部分成功。 */
export interface AiLookupResult {
  ok: boolean
  entries: DictionaryDefinition[]
  missing?: string[]
  message?: string
}

/** 逐帧广播（main → renderer，事件通道 mt::ai::ask-chunk）。 */
export interface AiAskChunk {
  requestId: string
  text: string
  done: boolean
  /** 文枢轨末帧带回的额度快照（可选，BYOK 轨没有） */
  quota?: AiQuotaInfo
  /** 结构化错误码（额度耗尽等）；有值时 text 是可读提示 */
  error?: string
}

/** AI 供给模式：byok = 本机自带 key 直连；wenshu = 文枢服务端供给（P1）。 */
export type AiProviderMode = 'byok' | 'wenshu'

/** 站内问答配置（偏好层，只存非秘密字段；key 走 keytar，永不进此结构）。 */
export interface AiProviderConfig {
  enabled: boolean
  baseURL: string
  model: string
  /** 供给模式；缺省按 byok 处理，保证老用户配置不失效 */
  mode?: AiProviderMode
}

export const DEFAULT_AI_PROVIDER: AiProviderConfig = {
  enabled: false,
  baseURL: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  mode: 'byok'
}

/**
 * 站内问答模型芯片的一键切换候选（BYOK 轨）。
 *
 * 只列「同一 OpenAI-compatible provider 下可直接换 model 字段」的项：
 * baseURL 与 apiKey 属于用户自配（也可能来自环境变量），换模型时绝不擅自
 * 改动，否则会出现「换了别家模型却还拿旧 key 打旧地址」的必失败请求。
 * 任意其它模型仍在 设置 → AI → 模型名 里手工填写；若当前 model 不在下表，
 * 芯片会把它置顶显示，避免列表里看不到已生效的选中项。
 */
export const AI_MODEL_PRESETS: string[] = [
  'deepseek-chat',
  'deepseek-reasoner',
  'deepseek-flash'
]

/** 文枢供给的额度信息（个人 + 学校池；公共散客 tenant 为 null）。 */
export interface AiQuotaInfo {
  personal: { granted: number; used: number; remaining: number }
  tenant: { granted: number; used: number; remaining: number } | null
}

/** 能力标志：main 按窗口类型 + 登录态判定，渲染端据此决定右栏挂载。 */
export interface AiCapabilities {
  chatAvailable: boolean
  /** 文枢供给轨是否可用（已登录 + 双门禁有余额）；仅本地版有，浏览器版恒 false */
  wenshuAvailable?: boolean
}

/** 设置页「测试连接 / 存 key」结果。 */
export interface AiProviderResult {
  ok: boolean
  message?: string
  /** key 是否已配置（只读状态，不回传 key 本身）。 */
  hasKey?: boolean
}

/** 从执行面板/控制台发起 AI 时附带的上下文。 */
export interface AiExecContext {
  /** 代码块在文档中的 0 基起始行。 */
  line?: number
  /** 代码块结束行（0 基，不含）。 */
  end?: number
  /** 围栏语言，如 bash / python。 */
  lang?: string
  /** 围栏 info-string（含参数）。 */
  info?: string
  /** 当前块的最终输出摘录，过长时由 main 截断。 */
  output?: string
}

/** 写任务文件的载荷：renderer 传选区与来源，main 落 .wenlan/ai-task.md。 */
export interface AiWriteTaskPayload {
  /** 工作目录（项目根），任务文件写在其中的 .wenlan/ 下。 */
  dir: string
  intent: AiTaskIntent
  /** 用户选中的原文（同时由 renderer 复制进剪贴板）。 */
  selection: string
  /** 选区所在文档绝对路径。 */
  source: string
  /** 自定义意图时用户填写的原话。 */
  customText?: string
  /** 是否允许自动生成 AI 规范；直接打开的 md 传 false。默认 true。 */
  ensureSpec?: boolean
  /** 从控制台发起时，产生这段输出的对应代码块源码。 */
  codeBlock?: string
  /** 从控制台发起时，补充块位置、语言与输出摘录。 */
  execContext?: AiExecContext
}

export interface AiWriteTaskResult {
  ok: boolean
  /** 任务文件路径；失败时为空。 */
  path?: string
  message?: string
}

/** 规范文件生成结果（§4.3，AGENTS.md 与 CLAUDE.md 两份）。 */
export interface AiSpecResult {
  ok: boolean
  /** 实际写入的工程根；课程工程内部目录上移到课程锚。 */
  root: string
  written: string[]
  skipped: string[]
  /** 工程根以下仍存在的旧 AGENTS.md / CLAUDE.md，只提示、不删除。 */
  duplicates: string[]
  /** 当前模板版本；manifest.specTemplate 落后时为 true（只提示、不覆盖）。 */
  specVersion: number
  outdated: boolean
  message?: string
}
