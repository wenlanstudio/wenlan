/**
 * 宿主桥接：文览页面被文枢网页 iframe 嵌入时，文档读写与导出改走页面消息（ADR-29 ⑤⑩）。
 *
 * 文览页面不持有文枢登录凭证：请求发给父页面，由持有凭证的文枢网页去调文枢接口，
 * 拿到结果再回传。独立打开（不经 iframe）时不走这里，仍用同源 /api 开发态接口。
 *
 * 消息形状：
 *   文览 → 文枢  { source: 'wenlan-web', type: 'request', reqId, op, payload }
 *                 { source: 'wenlan-web', type: 'ready' }
 *                 { source: 'wenlan-web', type: 'save-status', state, detail }
 *   文枢 → 文览  { source: 'wenshu-web', type: 'response', reqId, ok, data, error }
 *                 { source: 'wenshu-web', type: 'command', command: 'save' }
 */
const SOURCE = 'wenlan-web'
const HOST_SOURCE = 'wenshu-web'

export type HostOp =
  | 'list' | 'open' | 'create' | 'save' | 'delete' | 'export' | 'export-editable' | 'auth' | 'logout'
  | 'create-folder' | 'move' | 'list-tenants' | 'auth-request' | 'send-sms'

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** 导出要过投影服务逐页截屏，契约超时 120s；其余操作走内网接口 */
const TIMEOUT_MS: Record<HostOp, number> = {
  list: 30000,
  open: 30000,
  create: 30000,
  save: 30000,
  delete: 30000,
  export: 180000,
  'export-editable': 180000,
  auth: 15000,
  logout: 15000,
  'list-tenants': 15000,
  'create-folder': 30000,
  move: 30000,
  // 账户自助（绑换手机号/改密码/读资料）与绑定验证码：常规接口量级
  'auth-request': 30000,
  'send-sms': 30000,
}

const pending = new Map<string, Pending>()
const commandHandlers = new Set<(command: string, payload?: unknown) => void>()
let seq = 0
let parentOrigin = '*'
let listening = false

/** 是否被文枢网页嵌入（跨源 iframe） */
export function isEmbedded(): boolean {
  return typeof window !== 'undefined' && window.parent !== window
}

function resolveParentOrigin(): string {
  try {
    const fromQuery = new URL(window.location.href).searchParams.get('parentOrigin')
    if (fromQuery) return new URL(fromQuery).origin
  } catch { /* 参数不是合法 URL，按 referrer 兜底 */ }
  if (document.referrer) {
    try { return new URL(document.referrer).origin } catch { /* 同上 */ }
  }
  return '*'
}

function listen(): void {
  if (listening) return
  listening = true
  window.addEventListener('message', event => {
    if (event.source !== window.parent) return
    if (parentOrigin !== '*' && event.origin !== parentOrigin) return
    const data = event.data as {
      source?: string
      type?: string
      reqId?: string
      ok?: boolean
      data?: unknown
      error?: string
      command?: string
    } | null
    if (!data || data.source !== HOST_SOURCE) return
    if (data.type === 'response' && data.reqId) {
      const entry = pending.get(data.reqId)
      if (!entry) return
      pending.delete(data.reqId)
      clearTimeout(entry.timer)
      if (data.ok) entry.resolve(data.data)
      else entry.reject(new Error(data.error || '文枢网页未返回结果'))
      return
    }
    if (data.type === 'command' && data.command) {
      for (const handler of commandHandlers) handler(data.command, (data as { payload?: unknown }).payload)
    }
  })
}

/** 向持有登录凭证的文枢网页发一次请求，等它回结果 */
export function hostRequest<T>(op: HostOp, payload?: unknown): Promise<T> {
  if (!isEmbedded()) return Promise.reject(new Error('当前页面不在文枢网页内'))
  listen()
  const reqId = `${Date.now().toString(36)}-${++seq}`
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(reqId)
      reject(new Error(`文枢网页未在 ${TIMEOUT_MS[op] / 1000} 秒内响应（${op}）`))
    }, TIMEOUT_MS[op])
    pending.set(reqId, {
      resolve: resolve as (value: unknown) => void,
      reject,
      timer,
    })
    window.parent.postMessage({ source: SOURCE, type: 'request', reqId, op, payload }, parentOrigin)
  })
}

/** 单向通知父页面（就绪、保存状态） */
export function hostNotify(type: 'ready' | 'save-status', payload: Record<string, unknown> = {}): void {
  if (!isEmbedded()) return
  listen()
  window.parent.postMessage({ source: SOURCE, type, ...payload }, parentOrigin)
}

/** 父页面的命令（save 手动保存 / title 改标题） */
export function onHostCommand(handler: (command: string, payload?: unknown) => void): () => void {
  listen()
  commandHandlers.add(handler)
  return () => commandHandlers.delete(handler)
}

/** 初始化：确定父页面来源并装监听 */
export function initHost(): void {
  if (!isEmbedded()) return
  parentOrigin = resolveParentOrigin()
  listen()
}
