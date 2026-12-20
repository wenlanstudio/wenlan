import { BrowserWindow, ipcMain } from 'electron'
import { getAuthManager } from '../auth'

/**
 * 教学题卡 WS 宿主（D 阶段）。
 *
 * token 只在 main 进程：renderer 经 quiz::send 发消息，main 用文枢登录态连
 * /infra/ws 并把服务端推送广播给所有 renderer（quiz::message）。不复活旧
 * classbuzz Node WS，也不把 token 暴露给渲染进程。
 */

type WsLike = {
  readyState: number
  send(payload: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((event: { data: string }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
}

let socket: WsLike | null = null
let retry: ReturnType<typeof setTimeout> | null = null
const pending: Array<{ type: string; content: string }> = []

const wsUrl = (): string | null => {
  const auth = getAuthManager()
  const token = auth.getAccessToken()
  if (!token) return null
  const base = auth.getBaseUrl().replace(/\/+$/, '')
  const wsBase = base.replace(/^http/, 'ws')
  return `${wsBase}/infra/ws?token=${encodeURIComponent(token)}`
}

const flush = (): void => {
  if (!socket || socket.readyState !== 1) return
  while (pending.length) {
    const item = pending.shift()
    if (item) socket.send(JSON.stringify({ type: item.type, content: item.content }))
  }
}

const ensureSocket = (): void => {
  const url = wsUrl()
  if (!url) return
  if (socket && (socket.readyState === 0 || socket.readyState === 1)) return
  const WsCtor = (globalThis as unknown as { WebSocket?: new (url: string) => WsLike }).WebSocket
  if (!WsCtor) {
    console.error('[quiz-ws] 当前 Node 运行时没有 WebSocket，无法连接文枢题卡链路')
    return
  }
  if (retry) {
    clearTimeout(retry)
    retry = null
  }
  socket = new WsCtor(url)
  socket.onopen = () => {
    console.log('[quiz-ws] connected')
    flush()
  }
  socket.onmessage = event => {
    let frame: { type?: string; content?: string }
    try {
      frame = JSON.parse(event.data)
    } catch {
      return
    }
    if (!frame?.type) return
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('quiz::message', { type: frame.type, content: frame.content ?? '{}' })
    }
  }
  socket.onerror = () => {
    // onclose 会接手重连；这里不重复建连。
  }
  socket.onclose = () => {
    socket = null
    if (wsUrl()) {
      retry = setTimeout(ensureSocket, 3000)
    }
  }
}

const send = (type: string, content: string): void => {
  ensureSocket()
  if (socket && socket.readyState === 1) {
    socket.send(JSON.stringify({ type, content }))
  } else {
    pending.push({ type, content })
  }
}

export const registerQuizHandlers = (): void => {
  ipcMain.handle('quiz::connect', () => {
    ensureSocket()
  })
  ipcMain.handle('quiz::send', (_event, type: string, content: string) => {
    send(type, content)
  })
}
