"use strict"

/**
 * 文映投影引擎 · HTTP 入口（投影服务）。
 *
 * 只做三件事：探活、报版本、解析。编排/鉴权/持久化/缓存全在调用方文枢（ENGINE-API §1）。
 * 秘密流向：请求体含教师版原文，只在内存里过一遍，处理完即丢；日志只记长度与摘要哈希。
 */

const http = require("node:http")
const crypto = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")
const { readConfig } = require("./config")
const { parseDocument, requireRoot } = require("./core")
const { renderDeck, closeContext, PPTX_PROJECTIONS } = require("./render")
const { renderPptx } = require("./pptx")
const { playerBundle } = require("./player")
const { deriveDocument } = require("./derive")

function digest(md) {
  return crypto.createHash("sha256").update(md).digest("hex").slice(0, 8)
}

function send(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    ...extraHeaders,
  })
  res.end(payload)
}

function fail(res, status, code, message, detail = {}) {
  send(res, status, { code, message, detail })
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on("data", chunk => {
      size += chunk.length
      if (size > maxBytes) {
        reject(Object.assign(new Error("请求体过大"), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

function log(req, status, extra = "") {
  // 不打 md 正文，也不打 Authorization
  const line = `[engine] ${req.method} ${req.url} ${status}${extra ? " " + extra : ""}`
  process.stdout.write(line + "\n")
}

async function handle(req, res, config) {
  const url = new URL(req.url, `http://${config.host}:${config.port}`)
  const pathname = url.pathname.replace(/\/+$/, "") || "/"

  // 所有端点一律校验内网共享密钥，包括探活（防内网误入）
  if (req.headers.authorization !== `Bearer ${config.token}`) {
    log(req, 401)
    return fail(res, 401, "CONTRACT_UNAUTHORIZED", "内网共享密钥不正确")
  }

  if (pathname === "/v1/health" && req.method === "GET") {
    log(req, 200)
    return send(res, 200, {
      ok: true,
      engineVersion: config.engineVersion,
      capabilities: config.capabilities,
      projections: config.projections,
    })
  }

  if (pathname === "/v1/version" && req.method === "GET") {
    log(req, 200)
    return send(res, 200, { engineVersion: config.engineVersion, contract: config.contract })
  }

  // 放映器静态资源：kit/player 的浏览器 bundle + 放映态 CSS，由 wenshu 内联下发
  if (pathname === "/v1/player" && req.method === "GET") {
    try {
      const bundle = playerBundle(config.md2slidesRoot)
      log(req, 200, `scriptBytes=${Buffer.byteLength(bundle.script)}`)
      return send(res, 200, bundle)
    } catch (err) {
      log(req, 500)
      return fail(res, 500, "ENGINE_PLAYER_FAILED", err.message)
    }
  }

  if (pathname === "/v1/derive" && req.method === "POST") {
    let raw
    try {
      raw = await readBody(req, config.maxBodyBytes)
    } catch (err) {
      log(req, err.status || 400)
      return fail(res, err.status || 400, "CONTRACT_BODY_UNREADABLE", err.message)
    }
    let input
    try {
      input = JSON.parse(raw)
    } catch (err) {
      log(req, 400)
      return fail(res, 400, "CONTRACT_BAD_JSON", "请求体不是合法 JSON")
    }
    if (typeof input.md !== "string") {
      log(req, 400)
      return fail(res, 400, "CONTRACT_MISSING_MD", "缺少字符串字段 md")
    }
    const variant = input.variant || "reading"
    try {
      const result = deriveDocument(input.md, variant, config.md2slidesRoot)
      log(req, 200, `bytes=${Buffer.byteLength(input.md)} sha=${digest(input.md)}` +
        ` variant=${variant} removed=${result.removed.length}`)
      return send(res, 200, result)
    } catch (err) {
      log(req, err.status || 500)
      return fail(res, err.status || 500, err.code || "ENGINE_DERIVE_FAILED", err.message)
    }
  }

  if (pathname === "/v1/render" && req.method === "POST") {
    let raw
    try {
      raw = await readBody(req, config.maxBodyBytes)
    } catch (err) {
      log(req, err.status || 400)
      return fail(res, err.status || 400, "CONTRACT_BODY_UNREADABLE", err.message)
    }
    let input
    try {
      input = JSON.parse(raw)
    } catch (err) {
      log(req, 400)
      return fail(res, 400, "CONTRACT_BAD_JSON", "请求体不是合法 JSON")
    }
    if (typeof input.md !== "string") {
      log(req, 400)
      return fail(res, 400, "CONTRACT_MISSING_MD", "缺少字符串字段 md")
    }
    try {
      const options = input.options && typeof input.options === "object" ? input.options : {}
      const projection = input.projection || "teacher-deck"
      // pptx 族是二进制流，不能走 send() 的 JSON 封装
      if (PPTX_PROJECTIONS.includes(projection)) {
        const pptx = await renderPptx(input.md,
          { ...options, projection }, config.md2slidesRoot)
        log(req, 200, `bytes=${Buffer.byteLength(input.md)} sha=${digest(input.md)}` +
          ` projection=${projection} pages=${pptx.slideCount} notes=${pptx.notesCount}` +
          ` outBytes=${pptx.buffer.length} renderMs=${pptx.renderMs}`)
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "Content-Length": String(pptx.buffer.length),
          "X-Engine-Slide-Count": String(pptx.slideCount),
          "X-Engine-Notes-Count": String(pptx.notesCount),
          "X-Engine-Render-Ms": String(pptx.renderMs),
          "Cache-Control": "no-store",
        })
        return res.end(pptx.buffer)
      }
      const result = await renderDeck(input.md,
        { ...options, projection }, config.md2slidesRoot)
      log(req, 200, `bytes=${Buffer.byteLength(input.md)} sha=${digest(input.md)}` +
        ` projection=${projection} pages=${result.slideCount} renderMs=${result.renderMs}`)
      return send(res, 200, result)
    } catch (err) {
      log(req, err.status || 500)
      return fail(res, err.status || 500, err.code || "ENGINE_RENDER_FAILED",
        err.message, { projection: input.projection || "teacher-deck" })
    }
  }

  if (pathname === "/v1/parse") {
    if (req.method !== "POST") {
      log(req, 405)
      return fail(res, 405, "CONTRACT_METHOD_NOT_ALLOWED", "parse 只接受 POST")
    }
    let raw
    try {
      raw = await readBody(req, config.maxBodyBytes)
    } catch (err) {
      log(req, err.status || 400)
      return fail(res, err.status || 400, "CONTRACT_BODY_UNREADABLE", err.message)
    }
    let input
    try {
      input = JSON.parse(raw)
    } catch (err) {
      log(req, 400)
      return fail(res, 400, "CONTRACT_BAD_JSON", "请求体不是合法 JSON")
    }
    if (typeof input.md !== "string") {
      log(req, 400)
      return fail(res, 400, "CONTRACT_MISSING_MD", "缺少字符串字段 md")
    }
    try {
      const options = input.options && typeof input.options === "object" ? input.options : {}
      const result = parseDocument(input.md, options, config.md2slidesRoot)
      log(req, 200, `bytes=${Buffer.byteLength(input.md)} sha=${digest(input.md)} quizzes=${result.quizzes.length} problems=${result.problems.length}`)
      return send(res, 200, result)
    } catch (err) {
      log(req, 500)
      return fail(res, 500, "ENGINE_PARSE_FAILED", "讲义解析失败，请检查 md 或引擎依赖", {
        reason: err.message,
      })
    }
  }

  log(req, 404)
  return fail(res, 404, "CONTRACT_UNKNOWN_PATH", `未实现的端点：${pathname}`)
}

function createServer(config = readConfig()) {
  return http.createServer((req, res) => {
    handle(req, res, config).catch(err => {
      log(req, 500)
      fail(res, 500, "ENGINE_INTERNAL_ERROR", "引擎内部错误", { reason: err.message })
    })
  })
}

if (require.main === module) {
  const config = readConfig()
  try {
    requireRoot(config.md2slidesRoot, "投影服务")
  } catch (err) {
    process.stderr.write(`[engine] 启动失败：${err.message}\n`)
    process.exit(1)
  }
  const server = createServer(config)
  server.listen(config.port, config.host, () => {
    process.stdout.write(
      `[engine] md2slides-projection-service ${config.engineVersion} listening on http://${config.host}:${config.port}` +
      ` (capabilities=${config.capabilities.join(",")})\n`
    )
  })

  // 页面资源服务（W3a）：浏览器版文览的构建产物 + deck 资产，供文枢网页跨源 iframe 嵌入。
  // 单独一个监听器：公网可读、不带密钥，也不暴露任何投影接口。
  const { createWebServer } = require("./web-host")
  let webServer = null
  if (fs.existsSync(path.join(config.webRoot, "index.html"))) {
    webServer = createWebServer(config)
    webServer.listen(config.webPort, config.webHost, () => {
      process.stdout.write(
        `[web] 浏览器版文览页面资源 listening on http://${config.webHost}:${config.webPort}` +
        ` (root=${config.webRoot})\n`
      )
    })
  } else {
    process.stdout.write(
      `[web] 未找到浏览器版构建产物 ${config.webRoot}/index.html，页面资源服务未启动` +
      `（先跑 pnpm --filter wenlan-web build）\n`
    )
  }

  const shutdown = async () => {
    await closeContext()
    if (webServer) webServer.close()
    server.close(() => process.exit(0))
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

module.exports = { createServer, handle }
