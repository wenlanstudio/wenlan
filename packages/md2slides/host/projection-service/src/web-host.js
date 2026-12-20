"use strict"

/**
 * 浏览器版文览 · 页面资源服务（W3a，ADR-29 ④）。
 *
 * 只提供静态页面资源：浏览器版文览的构建产物（packages/web/dist）与放映器 deck 资产。
 * 不带内网共享密钥——页面资源是公网可读的；投影接口不在这个监听器上，
 * 仍在只听内网、一律校验密钥的投影服务端口（src/server.js）。
 *
 * 另含 deck 导出协议用的 /x 取图会话：deck 页面导出时会话必须有人应答，
 * 否则它会把 404 的 HTML 当 JSON 解析。浏览器版自己不出片（PPTX 由文枢调投影服务生成），
 * 这里只按协议应答，不消费图片。
 */

const http = require("node:http")
const crypto = require("node:crypto")
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")

/** deck 资产前缀：与浏览器版开发态（packages/web/vite.config.ts）保持一致 */
const DECK_PREFIXES = [
  "/deck.html", "/dist/", "/exec-present.js",
  "/assets.json", "/katex/", "/lib/", "/themes/", "/fonts/",
]

const EXTENSIONS = ["", ".html", ".js", ".css", ".json", ".png", ".woff", ".woff2", ".ttf", ".svg"]

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
}

/** 越界保护：解析后的路径必须落在根目录内 */
function safeResolve(root, pathname) {
  const target = path.resolve(root, "." + pathname)
  if (target !== root && !target.startsWith(root + path.sep)) return null
  return target
}

function findFile(root, pathname) {
  const base = safeResolve(root, pathname)
  if (!base) return null
  for (const suffix of EXTENSIONS) {
    const candidate = base + suffix
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch { /* 试下一个后缀 */ }
  }
  return null
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  })
  res.end(payload)
}

function sendFile(res, file, method) {
  const stat = fs.statSync(file)
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream"
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": stat.size,
    // 构建产物带内容哈希，可长缓存；其余一律协商缓存，页面更新才能立刻生效
    "Cache-Control": file.includes(`${path.sep}assets${path.sep}`)
      ? "public, max-age=31536000, immutable"
      : "no-cache",
    "X-Content-Type-Options": "nosniff",
  })
  if (method === "HEAD") return res.end()
  fs.createReadStream(file).pipe(res)
}

/** deck 导出协议的 /x 取图会话（与 packages/web/src/dev-api.ts 同形） */
function createExportSessions() {
  const sessions = new Map()

  return async function handleExport(req, res, url) {
    const op = url.searchParams.get("op")
    const sid = url.searchParams.get("sid") || ""
    if (op === "begin") {
      const id = crypto.randomBytes(8).toString("hex")
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `wenlan-web-export-${id}-`))
      sessions.set(id, { dir, files: 0 })
      return sendJson(res, 200, { sid: id, dir })
    }
    const session = sessions.get(sid)
    if (!session) return sendJson(res, 404, {})
    if (op === "page" || op === "media") {
      const name = url.searchParams.get("name") || ""
      if (!/^[\w.-]{1,120}$/.test(name) || name.includes("..")) return sendJson(res, 400, {})
      const chunks = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks).toString("utf8")
      await fsp.writeFile(path.join(session.dir, name), Buffer.from(body, "base64"))
      session.files++
      return sendJson(res, 200, {})
    }
    if (op === "done" || op === "abort") {
      sessions.delete(sid)
      if (op === "abort") await fsp.rm(session.dir, { recursive: true, force: true })
      return sendJson(res, 200, { dir: session.dir, files: session.files })
    }
    return sendJson(res, 400, {})
  }
}

function createWebServer(config) {
  const { webRoot, deckRoot } = config
  const handleExport = createExportSessions()

  return http.createServer((req, res) => {
    const url = new URL(req.url || "/", `http://${config.webHost}:${config.webPort}`)
    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return sendJson(res, 400, { code: "BAD_PATH" })
    }
    if (pathname.includes("\0")) return sendJson(res, 400, { code: "BAD_PATH" })

    if (req.method !== "GET" && req.method !== "HEAD" && pathname !== "/x") {
      return sendJson(res, 405, { code: "METHOD_NOT_ALLOWED" })
    }

    if (pathname === "/x") {
      handleExport(req, res, url).catch(() => sendJson(res, 500, { code: "EXPORT_SESSION_FAILED" }))
      return
    }

    // 开发态接口只在浏览器版独立打开时用；嵌入文枢网页时文档读写走页面消息
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return sendJson(res, 404, { code: "NO_SUCH_API" })
    }

    // 投影接口只在内网监听器上：这里明确 404，不让 SPA 回退把它伪装成 200
    if (pathname === "/v1" || pathname.startsWith("/v1/")) {
      return sendJson(res, 404, { code: "CONTRACT_UNKNOWN_PATH", message: "投影接口不在页面资源服务上" })
    }

    const isDeck = DECK_PREFIXES.some(prefix =>
      pathname === prefix.replace(/\/$/, "") || pathname.startsWith(prefix))
    // 构建产物 base 为 /editor/（vite.config.ts build），dist/index.html 里的资源路径是
    // /editor/assets/xxx；页面资源服务按 dist 根目录解析，需剥掉这个前缀才能命中文件。
    // 只剥页面资源，deck 资产前缀另有目录，不动。
    if (!isDeck && (pathname === "/editor" || pathname.startsWith("/editor/"))) {
      pathname = pathname.slice("/editor".length) || "/"
    }
    const root = isDeck ? deckRoot : webRoot
    let file = findFile(root, pathname === "/" ? "/index.html" : pathname)
    if (!file && !isDeck && !path.extname(pathname)) {
      // 前端路由回退：/documents/1 之类的路径交给 index.html
      file = findFile(webRoot, "/index.html")
    }
    if (!file) return sendJson(res, 404, { code: "NOT_FOUND", path: pathname })
    sendFile(res, file, req.method)
  })
}

module.exports = { createWebServer, DECK_PREFIXES }
