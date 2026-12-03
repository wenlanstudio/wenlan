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
