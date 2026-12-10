/** 外部 AI 桥接契约（external-ai-bridge.md §4.4 / §5）。 */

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

/** 选区浮动菜单的意图（external-ai-bridge.md §4.1）。 */
export type AiTaskIntent = 'ask' | 'rewrite' | 'explain' | 'custom'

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
