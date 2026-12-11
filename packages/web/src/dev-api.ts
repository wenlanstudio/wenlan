import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * deck 页面导出时用的 /x 取图会话。浏览器版不消费这些图片，但要按协议应答，
 * 否则 deck 会把 Vite 的 HTML 回退当成 JSON，报 Unexpected token '<'。
 * 与 md2slides host/server/index.js 的 handleExport 同形。
 */
export function createExportApi() {
  const sessions = new Map<string, { dir: string, files: number }>()
  const send = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    })
    res.end(body)
  }
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (url.pathname !== '/x') return next()
    const op = url.searchParams.get('op')
    const sid = url.searchParams.get('sid') || ''
    if (op === 'begin') {
      const id = crypto.randomBytes(8).toString('hex')
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), `wenlan-web-export-${id}-`))
      sessions.set(id, { dir, files: 0 })
      return send(res, 200, JSON.stringify({ sid: id, dir }))
    }
    const session = sessions.get(sid)
    if (!session) return send(res, 404, '{}')
    if (op === 'page' || op === 'media') {
      const name = url.searchParams.get('name') || ''
      if (!/^[\w.-]{1,120}$/.test(name) || name.includes('..')) return send(res, 400, '{}')
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      await fs.writeFile(path.join(session.dir, name), Buffer.from(Buffer.concat(chunks).toString('utf8'), 'base64'))
      session.files++
      return send(res, 200, '{}')
    }
    if (op === 'done' || op === 'abort') {
      sessions.delete(sid)
      if (op === 'abort') await fs.rm(session.dir, { recursive: true, force: true })
      return send(res, 200, JSON.stringify({ dir: session.dir, files: session.files }))
    }
    return send(res, 400, '{}')
  }
}

interface Doc {
  id: string
  title: string
  content: string
  updatedAt: string
}

const WELCOME = `---
title: 欢迎使用文览
---

# 欢迎使用文览

这是一个在线 Markdown 文档。左侧切换视图，顶部可以导出 PPTX 或放映。

\`\`\`mermaid
graph LR
  A[写作] --> B[查看]
  B --> C[放映]
\`\`\`
`

/**
 * W2 开发态的文档接口。W3 由文枢提供同形接口（ADR-29 ⑩：打开 / 保存 / 列出）。
 * 数据落在本包 .dev-data/，不进 git；浏览器版代码只认识这三个操作。
 */
export function createDevApi(dataDir: string) {
  const file = path.join(dataDir, 'documents.json')
  let seq = 0

  const load = async (): Promise<Doc[]> => {
    try {
      const value = JSON.parse(await fs.readFile(file, 'utf8'))
      return Array.isArray(value?.documents) ? value.documents : []
    } catch {
      return []
    }
  }

  const save = async (docs: Doc[]): Promise<void> => {
    await fs.mkdir(dataDir, { recursive: true })
    await fs.writeFile(file, JSON.stringify({ documents: docs }, null, 2), 'utf8')
  }

  const send = (res: ServerResponse, status: number, body: unknown): void => {
    const payload = JSON.stringify(body)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) })
    res.end(payload)
  }

  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    // 中间件挂在 /api 上，Connect 已剥掉该前缀，req.url 形如 /documents/:id
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] === 'export' && parts[1] === 'pptx' && req.method === 'POST') {
      // W2 开发态：浏览器版不自己跑渲染管线，转给文览服务器服务的投影接口。
      // W3 由文枢提供同形接口，浏览器版代码不变。
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { md: string, projection: string }
      const base = process.env.PROJECTION_BASE || 'http://127.0.0.1:49090'
      const upstream = await fetch(`${base}/v1/render`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.ENGINE_TOKEN || 'wenshu-engine-local-token'}`,
        },
        body: JSON.stringify({ md: input.md, projection: input.projection || 'teacher-pptx' }),
      })
      const buffer = Buffer.from(await upstream.arrayBuffer())
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'Content-Length': buffer.length,
        'X-Engine-Slide-Count': upstream.headers.get('x-engine-slide-count') || '0',
        'X-Engine-Notes-Count': upstream.headers.get('x-engine-notes-count') || '0',
      })
      res.end(buffer)
      return
    }
    if (parts[0] !== 'documents') return send(res, 404, { code: 'NO_SUCH_API' })
    const docs = await load()

    if (req.method === 'GET' && parts.length === 1) {
      return send(res, 200, { documents: docs.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })) })
    }
    if (req.method === 'POST' && parts.length === 1) {
      const doc: Doc = {
        id: `doc-${Date.now()}-${++seq}`,
        title: docs.length ? '未命名文档' : '欢迎使用文览',
        content: docs.length ? '' : WELCOME,
        updatedAt: new Date().toISOString(),
      }
      docs.push(doc)
      await save(docs)
      return send(res, 200, doc)
    }
    const id = parts[1]
    const index = docs.findIndex(d => d.id === id)
    if (index < 0) return send(res, 404, { code: 'DOC_NOT_FOUND' })

    if (req.method === 'GET') return send(res, 200, docs[index])

    if (req.method === 'PUT') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      let input: { title?: string, content?: string }
      try {
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return send(res, 400, { code: 'BAD_JSON' })
      }
      docs[index] = {
        ...docs[index],
        title: typeof input.title === 'string' ? input.title : docs[index].title,
        content: typeof input.content === 'string' ? input.content : docs[index].content,
        updatedAt: new Date().toISOString(),
      }
      await save(docs)
      return send(res, 200, { ok: true, savedAt: docs[index].updatedAt })
    }
    return send(res, 405, { code: 'METHOD_NOT_ALLOWED' })
  }
}
