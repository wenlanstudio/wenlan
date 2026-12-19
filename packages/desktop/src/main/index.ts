import './globalSetting'
import path from 'path'
import { app, dialog, crashReporter } from 'electron'
import log from 'electron-log'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { fileURLToPath } from 'url'
import Module from 'module'

// mdcode2run 以 link: 依赖接入，electron-builder 的 pnpm 收集器不会递归收
// 它的传递依赖；远端 shell 用的 ssh2 因此进不了 asar，打包版会报
// "SSH 库未安装：请在 mdcode2run 目录下执行 npm install ssh2"。
// 构建时把 ssh2 及纯 JS 依赖放进 extraResources/runtime-deps，这里在 main
// 启动最早期把它注册为模块搜索路径，mdcode2run 的 require("ssh2") 零改动。
{
  const runtimeDepsDir = app.isPackaged
    ? path.join(process.resourcesPath, 'runtime-deps')
    : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'runtime-deps')
  // ssh2 的传递依赖放在 runtime-deps/ssh2/_node_modules（刻意不叫 node_modules，
  // 否则 electron-builder 的全局 files 排除规则会把它从 extraResources 里剔掉）。
  // NODE_PATH 只认目录名，不要求它叫 node_modules，require("asn1") 照样能解析。
  const searchPaths = [
    path.join(runtimeDepsDir, 'ssh2', '_node_modules'),
    runtimeDepsDir
  ]
  const nodePath = process.env.NODE_PATH
  process.env.NODE_PATH = nodePath
    ? `${searchPaths.join(path.delimiter)}${path.delimiter}${nodePath}`
    : searchPaths.join(path.delimiter)
  // ESM 构建下 Module 对象仍可刷新 CJS 搜索路径（mdcode2run 是 CJS）。
  ;(Module as unknown as { _initPaths: () => void })._initPaths()
}

// CDP 验收配方：electron-vite 对 electron 参数的透传隔着 `--` 分隔（Chromium 不认
// 这个形态，调试端口起不来）。dev 验收用 WENLAN_CDP_PORT 注入端口；遮挡豁免全局
// 开着——被遮挡窗口的 CDP 截图否则是纯白。
if (process.env.WENLAN_CDP_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.WENLAN_CDP_PORT)
}
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

import cli from './cli'
import setupExceptionHandler, { initExceptionLogger } from './exceptionHandler'
import setupEnvironment from './app/env'
import type { AppEnvironment } from './app/env'
import { getLogLevel } from './utils'
import Accessor from './app/accessor'
import App from './app'
import { t } from './i18n'
import { registerSandboxIpcHandlers } from './ipc'
import { setPlantumlServerSource } from './ipc/diagram'
import { DEFAULT_PLANTUML_SERVER } from '@shared/types/preferences'
import { setMatplotlibSource, warmUpPythonDetection } from './ipc/matplotlib'
import { loadEngineProfile } from './mdcode2run/registry'
import { setGraphvizSource } from './ipc/graphviz'
import { setPlantumlSource } from './ipc/plantuml'
import { setCrossrefPathSource } from './utils/crossref'
import { initAuthManager, getAuthManager } from './auth'
import { initTeachingProjects } from './teaching/projectsRoot'
import { initLabCopyHandlers } from './teaching/labCopy'

// Set version strings into global and process.versions
process.env.MARKTEXT_VERSION = MARKTEXT_VERSION
process.env.MARKTEXT_VERSION_STRING = MARKTEXT_VERSION_STRING

// -----------------------------------------------
// Exception handling and logging setup
setupExceptionHandler()
const args = cli()
const appEnvironment = setupEnvironment(args as Record<string, unknown>)

const initializeLogger = (env: AppEnvironment): void => {
  log.initialize() // allows listening for logs from the renderer process
  log.transports.console.level = import.meta.env.DEV ? 'info' : 'error'
  log.transports.file.resolvePathFn = (variables) => {
    // electron-log's PathVariables type doesn't model the browserWindow field
    // that's available at runtime for renderer-process logs. Cast through
    // unknown to access it without weakening the rest of the variables type.
    const vars = variables as unknown as { browserWindow?: { id?: number } }
    if (vars.browserWindow && vars.browserWindow.id) {
      return path.join(env.paths.logPath, `renderer-${vars.browserWindow.id}.log`)
    }
    return path.join(env.paths.logPath, 'main.log')
  }
  log.transports.file.level = getLogLevel()
  log.transports.file.sync = true
  log.errorHandler.startCatching({
    onError(error: unknown) {
      // This callback receives the full Error object with stack
      log.error('Uncaught Exception:', (error as Error)?.stack)
    }
  })
  initExceptionLogger()
}

initializeLogger(appEnvironment)

// Handles native level crashes
crashReporter.start({
  companyName: '',
  productName: 'Wenlan',
  uploadToServer: false, // collect locally
  compress: true
})
process.on('uncaughtException', (err: Error) => {
  log.error('Main uncaughtException:', err.stack)
})
process.on('unhandledRejection', (reason) => {
  log.error('Main unhandledRejection:', reason)
})

// -----------------------------------------------
// Disable GPU if requested
if (args['--disable-gpu']) {
  app.disableHardwareAcceleration()
}

// Single instance lock (except macOS & development)
if (!process.mas && !import.meta.env.DEV) {
  // The running instance reads the files to open from this copy of the command
  // line; see its `second-instance` handler.
  const gotLock = app.requestSingleInstanceLock({ argv: process.argv })
  if (!gotLock) {
    process.stdout.write(t('error.otherInstanceDetected'))
    process.exit(0)
  }
}

// Register sandbox-safe IPC handlers used by the contextBridge preload
registerSandboxIpcHandlers()

// 教学客户端身份单例：token 只活在 main，经 safeStorage 落盘 userData。
initAuthManager(appEnvironment.paths.userDataPath)
void getAuthManager().init()

// Windows-specific AppUserModelID
electronApp.setAppUserModelId('io.github.quqingyuan.wenlan')

// Dev shortcuts and reload suppression
app.on('browser-window-created', (_, window) => {
  optimizer.watchWindowShortcuts(window)
})

// Instantiate and start the main App controller
let accessor: Accessor
try {
  accessor = new Accessor(appEnvironment)
} catch (err) {
  const errorObj = err instanceof Error ? err : new Error(String(err))
  const msgHint = errorObj.message.includes('Config schema violation')
    ? t('error.configSchemaViolation')
    : ''
  log.error(t('error.initializationFailed', { hint: msgHint }), errorObj)

  const EXIT_ON_ERROR = !!process.env.MARKTEXT_EXIT_ON_ERROR
  const SHOW_ERROR_DIALOG = !process.env.MARKTEXT_ERROR_INTERACTION
  if (!EXIT_ON_ERROR && SHOW_ERROR_DIALOG) {
    dialog.showErrorBox(
      t('error.startupError'),
      `${msgHint}${errorObj.message}\n\n${errorObj.stack ?? ''}`
    )
  }
  process.exit(1)
}
// PlantUML 服务地址是兜底通道的常量：本地 jar 不可用时才走公有服务。
setPlantumlServerSource(() => DEFAULT_PLANTUML_SERVER)
// matplotlib 没有开关：围栏标成 matplotlib 且解释器可用就渲染。解释器取「代码执行」
// 的 python.PYTHON_PATH（用户在那儿配过就用它），留空则自动探测——探测要为每个候选
// 起进程，所以在这里预热，而不是等第一张图。
setMatplotlibSource(() => ({
  pythonPath: String(loadEngineProfile().python?.PYTHON_PATH ?? '')
}))
warmUpPythonDetection()
// 图表渲染器路径（设置 → 图片 → 图表渲染）懒读偏好：改完下一次渲染即生效，不必重启。
// 留空 = 自动探测——dot 走 GRAPHVIZ_DOT → 安装目录 → PATH，PlantUML 走
// PLANTUML_JAR → 内置 jar，Java 走 PLANTUML_JAVA → JAVA_HOME → PATH（要 11+）。
// crossref 路径同样懒读偏好：设置页改完立即对导出生效，env 由 findCrossref 兜底。
setCrossrefPathSource(() => String(accessor.preferences.getItem('crossrefPath') ?? ''))
setGraphvizSource(() => String(accessor.preferences.getItem('graphvizDotPath') ?? ''))
setPlantumlSource(() => ({
  jarPath: String(accessor.preferences.getItem('plantumlJarPath') ?? ''),
  javaPath: String(accessor.preferences.getItem('plantumlJavaPath') ?? ''),
  // 「代码执行」里配过的 JDK 也算数：一台机器一个 Java，图表不该再让用户填第二遍。
  jdkHome: String(loadEngineProfile().java?.JAVA_HOME ?? '')
}))

// 课程工作区根目录：按当前文枢身份隔离；偏好就绪后由 AuthManager 提供 profile key。
initTeachingProjects(accessor.preferences, appEnvironment.paths.userDataPath, () => {
  const identity = getAuthManager().getIdentity()
  return identity
    ? { key: identity.key, kind: identity.kind, tenantId: identity.tenantId, userId: identity.userId }
    : null
})
// E4：实验副本落盘（{projectsRoot}/{courseCode}/doc/，sidecar 归属 + 回填写回）。
initLabCopyHandlers()

const appController = new App(accessor, args as unknown as { _: string[] })
appController.init()

// Quit when all windows are closed (except on macOS)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
