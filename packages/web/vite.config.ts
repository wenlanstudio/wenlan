import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import svgLoader from 'vite-svg-loader'
import postcssPresetEnv from 'postcss-preset-env'
import { createDevApi, createExportApi } from './src/dev-api'

const here = dirname(fileURLToPath(import.meta.url))
const desktop = resolve(here, '../desktop')
const md2slides = resolve(here, '../md2slides')
const workspace = resolve(here, '../..')

function devApi(): Plugin {
  const api = createDevApi(resolve(here, '.dev-data'))
  const exportApi = createExportApi()
  return {
    name: 'wenlan-web-dev-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => { void exportApi(req, res, next) })
      server.middlewares.use('/api', (req, res, next) => {
        void api(req, res, next)
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api', (req, res, next) => {
        void api(req, res, next)
      })
    },
  }
}

function deckAssets(): Plugin {
  const base = resolve(desktop, 'resources/md2slides')
  const extensions = ['', '.html', '.js', '.css', '.json', '.png', '.woff', '.woff2', '.ttf', '.svg']
  const serve = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = decodeURIComponent(url.pathname)
    const deckPath = ['/deck.html', '/dist/', '/quiz-deck.js', '/exec-present.js', '/assets.json', '/katex/', '/lib/', '/themes/', '/fonts/']
    if (!deckPath.some(prefix => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix))) return next()
    // 浏览器版复用文览已经打好的 deck-full 资产，不在网页侧重跑构建管线
    const rel = pathname === '/deck.html' ? 'deck.html' : pathname.slice(1)
    const file = resolve(base, rel)
    if (!file.startsWith(base)) return next()
    void (async () => {
      const fs = await import('node:fs/promises')
      for (const suffix of extensions) {
        try {
          const target = file + suffix
          const stat = await fs.stat(target)
          if (!stat.isFile()) continue
          const body = await fs.readFile(target)
          const type = target.endsWith('.js') ? 'text/javascript'
            : target.endsWith('.css') ? 'text/css'
              : target.endsWith('.html') ? 'text/html; charset=utf-8'
                : target.endsWith('.json') ? 'application/json'
                  : target.endsWith('.svg') ? 'image/svg+xml'
                    : target.endsWith('.woff2') ? 'font/woff2'
                      : target.endsWith('.woff') ? 'font/woff'
                        : target.endsWith('.ttf') ? 'font/ttf'
                          : target.endsWith('.png') ? 'image/png'
                            : 'application/octet-stream'
          res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length })
          res.end(body)
          return
        } catch { /* 尝试下一个后缀 */ }
      }
      next()
    })()
  }
  return {
    name: 'wenlan-web-deck-assets',
    configureServer(server) {
      server.middlewares.use(serve)
    },
  }
}

export default defineConfig(({ command }) => ({
  root: here,
  // 部署到 /editor/ 子路径；从配置里给值，避免 shell 的 --base /editor/ 被 Git Bash 路径转换污染
  base: command === 'build' ? '/editor/' : '/',
  plugins: [devApi(), deckAssets(), vue(), svgLoader()],
  resolve: {
    alias: {
      '@': resolve(desktop, 'src/renderer/src'),
      common: resolve(desktop, 'src/common'),
      '@shared': resolve(desktop, 'src/shared'),
      path: resolve(desktop, 'src/renderer/src/node/platformPath.ts')
    },
    extensions: ['.mjs', '.ts', '.js', '.json', '.vue']
  },
  assetsInclude: ['**/*.md'],
  define: {
    global: 'globalThis'
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: { allow: [workspace] }
  },
  css: {
    postcss: {
      plugins: [postcssPresetEnv({
        stage: 0,
        features: { 'nesting-rules': true, 'logical-properties-and-values': false }
      })]
    }
  },
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true
  }
}))
