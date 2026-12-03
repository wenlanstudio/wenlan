import { net } from 'electron'
import log from 'electron-log'

/**
 * 下载前的网络质量门控（2026-12-03）。
 *
 * 应用无法可靠识别「手机热点」：桌面版 Chromium 的
 * navigator.connection.type 不实现，SSID / 上游共享方式属于系统隐私，
 * Node 的 os.networkInterfaces() 只有网卡名。所以不猜网络类型，改用
 * 「小包试探」这个代理信号：对安装包发一次 256KB 的 Range 请求测实际
 * 速率，过慢就整体延后下载，等下次启动或用户点徽标重试。
 *
 * 探测失败一律返回 ok:false，调用方应放行下载而不是阻断——试探是加分项，
 * 不能因为 CDN 不支持 Range 或代理异常就让用户永远装不上更新。
 */

const PROBE_BYTES = 256 * 1024

export interface ProbeResult {
  ok: boolean
  /** KB/s。ok=false 时为 0。 */
  kbps: number
}

export function probeDownloadSpeed(url: string, timeoutMs = 6000): Promise<ProbeResult> {
  return new Promise((resolve) => {
    let settled = false
    let bytes = 0
    let firstByteAt = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    let req: Electron.ClientRequest

    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const elapsedMs = Math.max(1, Date.now() - (firstByteAt || Date.now()))
      const kbps = ok ? (bytes / elapsedMs / 1024) * 1000 : 0
      resolve({ ok: ok && bytes > 0, kbps })
    }

    try {
      req = net.request({ method: 'GET', url, redirect: 'follow' })
    } catch (err) {
      log.warn('[update] probe request creation failed:', err)
      resolve({ ok: false, kbps: 0 })
      return
    }

    req.setHeader('Range', `bytes=0-${PROBE_BYTES - 1}`)
    req.on('response', (response) => {
      const status = response.statusCode
      if (status !== 200 && status !== 206) {
        req.abort()
        finish(false)
        return
      }
      response.on('data', (chunk: Buffer) => {
        if (!firstByteAt) firstByteAt = Date.now()
        bytes += chunk.length
        // 服务端忽略 Range 返回整个 200MB 时，读够探测量就立刻断开，
        // 绝不把完整安装包拉进内存。
        if (bytes >= PROBE_BYTES) {
          req.abort()
          finish(true)
        }
      })
      response.on('end', () => finish(true))
      response.on('error', () => finish(false))
    })
    req.on('error', () => finish(false))
    timer = setTimeout(() => {
      req.abort()
      finish(false)
    }, timeoutMs)
    req.end()
  })
}
