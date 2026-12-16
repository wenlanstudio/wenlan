import { autoUpdater } from 'electron-updater'
import type { UpdateCheckResult } from 'electron-updater'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import log from 'electron-log'

/**
 * 更新源候选链（2026-11-26）：GitHub 国内连通随机，OSS 镜像为主线路。
 *
 * 候选顺序（last-good 优先）：
 *   oss    — 阿里云 OSS 镜像，CI 每次发版同步（release.yml sync-to-oss step）；
 *            2026-12-15 起走自有域名 download.wenlanstudio.cn（证书已托管到 OSS），
 *            指向同一 Bucket/路径，仅访问入口从默认域名换成自有域名。
 *   github — 官方 GitHub Releases（海外线路 / OSS 缺位的兜底）
 *   ghproxy— gh-proxy.com 包裹的 GitHub latest（第三方免费服务，聊胜于无的末位兜底）
 *
 * 每个平台一个 OSS 子目录：win / mac / linux（electron-updater 的 generic
 * provider 会按平台自动追加 latest.yml / latest-mac.yml / latest-linux.yml）。
 * 目录里 latest*.yml 与安装包、blockmap 同层——blockmap 差量更新靠 Range 请求，
 * OSS 原生支持。
 *
 * 2026-12-03：换源从「只覆盖检查」扩到「覆盖下载」。
 *   检查阶段只拿 latest*.yml，清单存在就算成功——但清单可能领先于安装包
 *   （OSS 已写 1.4.1 的 latest.yml、exe 却还是 404），此时用户会看到
 *   「发现新版本」却下载失败。故：
 *     - 下载阶段：downloadUpdateAcrossFeeds 逐源「重 check + downloadUpdate」，
 *       某源下载失败即降权该源并换下一源，直到成功或全部失败。
 *     - 排序：未降权源优先于已降权源，其次 lastGood；降权 24h 后自动恢复，
 *       避免 OSS 修好后被永久拉黑。
 *
 * 2026-12-03（检查链根治，本机实证）：
 *   - 旧逻辑「第一个可达源就 return」，gh-proxy 缓存陈旧清单时直接判
 *     「无更新」，后面清单已是新版的 OSS / GitHub 根本不会被问到。
 *     现在：清单可达但无更新时继续试下一源，在所有「有更新」的源里取最高版本。
 *   - electron-updater 内部用 checkForUpdatesPromise 给在途检查去重：某个源的
 *     请求一旦挂起，之后即便 setFeedURL 换了源，checkForUpdates() 也只返回
 *     同一个挂起的 promise，整个更新入口永久失灵。现在每次检查带超时，
 *     超时后清掉内部去重锁，并把该源的迟到事件标记为陈旧、不再弹给用户。
 *   - 检查阶段不再写 lastGood：清单可达 ≠ 清单新鲜，只有真正下载成功才记好源。
 *     gh-proxy 固定末位，也不允许被 lastGood 提升。
 */

const OSS_BASE = 'https://download.wenlanstudio.cn'
const GH_OWNER = 'wenlanstudio'
const GH_REPO = 'wenlan'
const GH_LATEST_DIR = `https://github.com/${GH_OWNER}/${GH_REPO}/releases/latest/download`
const GH_PROXY_DIR = `https://gh-proxy.com/${GH_LATEST_DIR}`

// 下载失败的源被降到健康源之后；到期自动恢复。
const DEGRADE_TTL_MS = 24 * 60 * 60 * 1000
// 单个源拉 latest*.yml 的上限。清单只有几百字节，8 秒足够；超时即换源，
// 绝不让它把整条链（以及 electron-updater 的内部去重锁）拖死。
const CHECK_TIMEOUT_MS = 8_000
// 被放弃的请求可能在几十秒后才 emit error / update-available，这些迟到事件
// 不能弹错误、不能改状态机。
const STALE_EVENT_WINDOW_MS = 60_000

export type FeedId = 'oss' | 'github' | 'ghproxy'
const FEED_IDS: FeedId[] = ['oss', 'github', 'ghproxy']

interface FeedCandidate {
  id: FeedId
  options: Parameters<typeof autoUpdater.setFeedURL>[0]
}

interface FeedState {
  /** 上次「检查成功」的源：清单可达，用于避免每次先撞不可达的源。 */
  lastGood?: FeedId
  /** 上次「下载失败」的源 -> 失败时间戳，用于降权。 */
  degraded?: Partial<Record<FeedId, number>>
}

function ossDirForPlatform(): string {
  if (process.platform === 'win32') return 'win'
  if (process.platform === 'darwin') return 'mac'
  return 'linux'
}

function allCandidates(): FeedCandidate[] {
  const dir = ossDirForPlatform()
  return [
    { id: 'oss', options: { provider: 'generic', url: `${OSS_BASE}/${dir}` } },
    { id: 'github', options: { provider: 'github', owner: GH_OWNER, repo: GH_REPO } },
    { id: 'ghproxy', options: { provider: 'generic', url: GH_PROXY_DIR } }
  ]
}

// ---------------------------------------------------------------
// 源状态：userData/update-feed.json。
// 旧版本只写 { lastGood }，这里向后兼容；读时过滤掉已过期的降权记录。
// ---------------------------------------------------------------

function stateFile(): string {
  return path.join(app.getPath('userData'), 'update-feed.json')
}

function readState(): FeedState {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as FeedState | null
    if (!parsed || typeof parsed !== 'object') return {}
    const state: FeedState = {}
    if (FEED_IDS.includes(parsed.lastGood as FeedId)) {
      state.lastGood = parsed.lastGood
    }
    const raw = parsed.degraded
    if (raw && typeof raw === 'object') {
      const degraded: Partial<Record<FeedId, number>> = {}
      for (const id of FEED_IDS) {
        const at = raw[id]
        if (typeof at === 'number' && Number.isFinite(at) && Date.now() - at < DEGRADE_TTL_MS) {
          degraded[id] = at
        }
      }
      if (Object.keys(degraded).length > 0) state.degraded = degraded
    }
    return state
  } catch {
    // 首次运行 / 文件缺失 / 解析失败——全部视为无记忆。
    return {}
  }
}

function writeState(state: FeedState): void {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(state))
  } catch (err) {
    log.warn('[update] failed to persist update feed state:', err)
  }
}

/** 下载失败：降权该源；若它还是 lastGood，一并清掉好源记忆。 */
function markDownloadFailed(id: FeedId): void {
  const state = readState()
  const degraded = { ...state.degraded, [id]: Date.now() }
  const next: FeedState = { degraded }
  if (state.lastGood && state.lastGood !== id) next.lastGood = state.lastGood
  writeState(next)
}

/** 下载成功：记为好源，并解除该源降权。 */
function markDownloadSucceeded(id: FeedId): void {
  const degraded = { ...readState().degraded }
  delete degraded[id]
  const next: FeedState = { lastGood: id }
  if (Object.keys(degraded).length > 0) next.degraded = degraded
  writeState(next)
}

export function orderedCandidates(): FeedCandidate[] {
  const { lastGood, degraded = {} } = readState()
  const rank = (candidate: FeedCandidate): number => {
    if (degraded[candidate.id]) return 100
    // 第三方缓存：今天两次给出陈旧清单、一次请求直接挂起。固定末位，
    // 且不允许被 lastGood 提升，只在别人都不可用时才兜底。
    if (candidate.id === 'ghproxy') return 10
    if (candidate.id === lastGood) return 0
    return 1
  }
  // 稳定排序：同 rank 时保留 oss → github → ghproxy 的固定次序。
  return [...allCandidates()].sort((a, b) => rank(a) - rank(b))
}

// ---------------------------------------------------------------
// 链式检查：逐源 setFeedURL + checkForUpdates，无更新 / 失败都继续换源，
// 在「有更新」的源里取最高版本。链期间 marktext.ts 的 autoUpdater 事件
// 监听须全部静默（isFeedChainRunning），否则中间源会误报「已是最新」，
// 或把 activeVersion 覆盖成末位缓存源的版本；最终状态由检查结果统一广播。
// ---------------------------------------------------------------

let chainRunning = false
/** 检查阶段胜出的源，下载链从它开始。 */
let activeFeedId: FeedId | null = null
let staleEventsUntil = 0

export function isFeedChainRunning(): boolean {
  return chainRunning
}

export function isDownloadChainRunning(): boolean {
  return downloadChainRunning
}

export type FeedChainResult =
  | { ok: true; source: FeedId; updateAvailable: boolean; version?: string }
  | { ok: false; error: Error }

/**
 * electron-updater 6.8.9 用 checkForUpdatesPromise 给在途检查去重：某个源的
 * 请求挂起时，后续 checkForUpdates()（哪怕已换源）只会拿到同一个挂起的
 * promise。超时后必须把这个内部锁清空，否则整个更新入口永久失灵。
 */
function resetUpdaterCheckLock(): void {
  // AppUpdater.checkForUpdatesPromise 是 private：直接交叉类型会被 TS 约简成
  // never（private 不能出现在交叉的另一侧），先整体转 unknown 再断言。
  const internal = autoUpdater as unknown as {
    checkForUpdatesPromise?: Promise<unknown> | null
  }
  internal.checkForUpdatesPromise = null
}

/** 被放弃的请求迟到 emit 的事件：只记日志，不弹给用户、不改状态机。 */
export function isStaleUpdaterEvent(): boolean {
  return Date.now() < staleEventsUntil
}

function checkWithTimeout(timeoutMs: number): Promise<UpdateCheckResult | null> {
  return new Promise((resolve, reject) => {
    let settled = false
    let pending: Promise<UpdateCheckResult | null>
    try {
      pending = autoUpdater.checkForUpdates()
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
      return
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resetUpdaterCheckLock()
      staleEventsUntil = Date.now() + STALE_EVENT_WINDOW_MS
      reject(new Error(`update check timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    // 迟到的 resolve/reject 一律吞掉：对应的 HTTP 请求已被放弃。
    pending.then(
      (result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      },
      (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    )
  })
}

/** 多个源都报有更新时挑最高版本；不替代 electron-updater 的可用性判定。 */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const [core, ...pre] = value.replace(/^v/, '').split('-')
    return {
      parts: core.split('.').map((part) => Number.parseInt(part, 10) || 0),
      pre: pre.join('-')
    }
  }
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i++) {
    const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  if (!left.pre && right.pre) return 1
  if (left.pre && !right.pre) return -1
  if (!left.pre) return 0
  return left.pre.localeCompare(right.pre)
}

export async function checkForUpdatesAcrossFeeds(
  opts: { timeoutMs?: number } = {}
): Promise<FeedChainResult> {
  const timeoutMs = opts.timeoutMs ?? CHECK_TIMEOUT_MS
  chainRunning = true
  try {
    let best: { candidate: FeedCandidate; version: string } | null = null
    let reachable: FeedId | null = null
    for (const candidate of orderedCandidates()) {
      try {
        log.info(`[update] checking feed: ${candidate.id}`)
        autoUpdater.setFeedURL(candidate.options)
        const result = await checkWithTimeout(timeoutMs)
        const version = result?.updateInfo?.version ?? ''
        const available = result?.isUpdateAvailable === true
        if (reachable === null) reachable = candidate.id
        log.info(
          `[update] feed ok: ${candidate.id} (version=${version}, updateAvailable=${available})`
        )
        // 清单可达但版本不新（缓存陈旧）：继续试后面的源，否则 OSS / GitHub
        // 上的新版本永远看不到。
        if (!available) continue
        if (!best || compareVersions(version, best.version) > 0) {
          best = { candidate, version }
        }
      } catch (err) {
        log.warn(
          `[update] feed failed: ${candidate.id}:`,
          err instanceof Error ? err.message : String(err)
        )
      }
    }
    if (best) {
      // 遍历结束时 autoUpdater 停在最后一个源；下载必须用胜出源的
      // updateInfoAndProvider，否则会拿陈旧清单里的包名去下载。
      autoUpdater.setFeedURL(best.candidate.options)
      activeFeedId = best.candidate.id
      return {
        ok: true,
        source: best.candidate.id,
        updateAvailable: true,
        version: best.version
      }
    }
    activeFeedId = null
    if (reachable === null) return { ok: false, error: new Error('All update feeds failed') }
    return { ok: true, source: reachable, updateAvailable: false }
  } finally {
    chainRunning = false
  }
}

// ---------------------------------------------------------------
// 链式下载：换源必须重新 checkForUpdates——updateInfo.files[].url / sha512
// 来自上一个源的清单，只 setFeedURL 不重 check 的话下载仍指向 404 的包。
// 期间 isDownloadChainRunning 为真：error / update-available /
// update-not-available 三个监听都要静默，避免中间源失败弹错、重复弹确认框。
// ---------------------------------------------------------------

let downloadChainRunning = false

/** 下载从检查阶段成功的源开始；该源已被降权时保持健康源优先。 */
function downloadOrder(): FeedCandidate[] {
  const ordered = orderedCandidates()
  const active = activeFeedId
  if (!active) return ordered
  const index = ordered.findIndex((c) => c.id === active)
  if (index <= 0 || readState().degraded?.[active]) return ordered
  const [preferred] = ordered.splice(index, 1)
  return [preferred, ...ordered]
}

/**
 * 取消状态。`activeToken` 来自 checkForUpdates() 返回的 UpdateCheckResult，
 * 是 electron-updater 自己那份 CancellationToken（与它内部的
 * CancellationError 同源），cancel() 才能真正中止在途的 HTTP 请求；
 * 自己 new 一个别的包版本的 token 会因为 instanceof 不匹配而退化成弹错误。
 * `abortRequested` 负责让整条换源链停下：否则取消只作用于当前源，
 * 循环会把 CancellationError 当成「这个源坏了」继续试下一个源。
 */
let activeToken: UpdateCheckResult['cancellationToken'] = undefined
let abortRequested = false

/** 用户主动取消下载。返回是否已成功发出取消信号。 */
export function cancelActiveDownload(): boolean {
  if (!downloadChainRunning) return false
  abortRequested = true
  activeToken?.cancel()
  return true
}

const isCancelled = (): boolean => abortRequested || activeToken?.cancelled === true

export type UpdatePhase =
  | { phase: 'checking'; source: FeedId }
  | { phase: 'probing'; source: FeedId }
  | { phase: 'downloading'; source: FeedId; version: string }
  | { phase: 'switching'; from: FeedId; reason: string }
  | { phase: 'done'; source: FeedId }

export interface DownloadOptions {
  /** 阶段变化回调：换源/重检查/试探/下载开始都在这里上报，供状态卡片显示。 */
  onPhase?: (phase: UpdatePhase) => void
  /** 小包试探。返回 ok=false 表示探测失败（此时不阻断、按原流程下载）。 */
  probe?: (url: string) => Promise<{ ok: boolean; kbps: number }>
  /** 低于该速率（KB/s）判定网络不佳，整体中止；不写源降权。默认 150。 */
  minSpeedKbps?: number
  /** 换源重检查的单源超时（ms）。默认 CHECK_TIMEOUT_MS；单测可缩短。 */
  checkTimeoutMs?: number
  /** 小包试探的超时（ms）。默认 10s，超时按「探测失败」放行下载。 */
  probeTimeoutMs?: number
}

/** 通用超时包装：试探是加分项，绝不能因为自定义 probe 挂起把下载链拖死。 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

type DownloadOutcome = { cancelled?: boolean; slowNetwork?: boolean }

export type DownloadChainResult =
  | ({ ok: true; source: FeedId } & DownloadOutcome)
  | ({ ok: false; error: Error } & DownloadOutcome)

/** 把 latest.yml 里的文件名解析成可探测的绝对 URL。 */
function packageUrlFor(check: UpdateCheckResult, id: FeedId): string | null {
  const raw = check.updateInfo?.files?.[0]?.url
  if (!raw) return null
  if (/^https?:\/\//i.test(raw)) return raw
  const base =
    id === 'github'
      ? `${GH_LATEST_DIR}/`
      : id === 'ghproxy'
        ? `${GH_PROXY_DIR}/`
        : `${OSS_BASE}/${ossDirForPlatform()}/`
  try {
    return new URL(raw, base).href
  } catch {
    return null
  }
}

const cancelledResult = (): DownloadChainResult => ({
  ok: false,
  error: new Error('Update download cancelled'),
  cancelled: true
})

export async function downloadUpdateAcrossFeeds(
  opts: DownloadOptions = {}
): Promise<DownloadChainResult> {
  downloadChainRunning = true
  abortRequested = false
  activeToken = undefined
  let lastError = new Error('No download candidate')
  try {
    for (const candidate of downloadOrder()) {
      if (isCancelled()) return cancelledResult()
      log.info(`[update] downloading from feed: ${candidate.id}`)
      opts.onPhase?.({ phase: 'checking', source: candidate.id })
      autoUpdater.setFeedURL(candidate.options)

      let check: UpdateCheckResult | null = null
      try {
        check = await checkWithTimeout(opts.checkTimeoutMs ?? CHECK_TIMEOUT_MS)
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
        markDownloadFailed(candidate.id)
        log.warn(`[update] download check failed: ${candidate.id}: ${lastError.message}`)
        opts.onPhase?.({ phase: 'switching', from: candidate.id, reason: lastError.message })
        continue
      }
      if (isCancelled()) return cancelledResult()
      if (check === null || check.isUpdateAvailable !== true) {
        // 版本状态变了（或该源清单陈旧），不是源损坏，不降权。
        log.warn(`[update] feed ${candidate.id} has no available update; skipping`)
        continue
      }

      activeToken = check.cancellationToken ?? undefined
      if (opts.probe) {
        const url = packageUrlFor(check, candidate.id)
        if (url) {
          opts.onPhase?.({ phase: 'probing', source: candidate.id })
          const result = await withTimeout(
            opts.probe(url),
            opts.probeTimeoutMs ?? 10_000,
            'speed probe'
          ).catch(() => ({ ok: false, kbps: 0 }))
          if (isCancelled()) return cancelledResult()
          const floor = opts.minSpeedKbps ?? 150
          if (result.ok && result.kbps > 0 && result.kbps < floor) {
            log.warn(`[update] network too slow (${Math.round(result.kbps)} KB/s); deferring download`)
            return {
              ok: false,
              error: new Error(`Network too slow (${Math.round(result.kbps)} KB/s)`),
              slowNetwork: true
            }
          }
        }
      }

      opts.onPhase?.({
        phase: 'downloading',
        source: candidate.id,
        version: check.updateInfo.version
      })
      try {
        await autoUpdater.downloadUpdate(check.cancellationToken)
      } catch (err) {
        if (isCancelled()) return cancelledResult()
        lastError = err instanceof Error ? err : new Error(String(err))
        markDownloadFailed(candidate.id)
        log.warn(`[update] download failed: ${candidate.id}: ${lastError.message}`)
        opts.onPhase?.({ phase: 'switching', from: candidate.id, reason: lastError.message })
        continue
      }
      if (isCancelled()) return cancelledResult()
      markDownloadSucceeded(candidate.id)
      activeFeedId = candidate.id
      opts.onPhase?.({ phase: 'done', source: candidate.id })
      log.info(`[update] download ok: ${candidate.id}`)
      return { ok: true, source: candidate.id }
    }
    activeFeedId = null
    return { ok: false, error: new Error(`All download feeds failed: ${lastError.message}`) }
  } finally {
    downloadChainRunning = false
    activeToken = undefined
  }
}

// ---------------------------------------------------------------
// 「已下载、等待用户确认安装」状态：userData/update-ready.json。
// autoInstallOnAppQuit 已关闭，重启后必须靠它把就绪徽标还原回来。
// ---------------------------------------------------------------

export interface ReadyState {
  version: string
  source: FeedId
  downloadedAt: number
}

const readyFile = (): string => path.join(app.getPath('userData'), 'update-ready.json')

export function readReadyState(): ReadyState | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(readyFile(), 'utf8')) as ReadyState | null
    if (!parsed || typeof parsed.version !== 'string' || !FEED_IDS.includes(parsed.source)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function writeReadyState(state: ReadyState): void {
  try {
    fs.writeFileSync(readyFile(), JSON.stringify(state))
  } catch (err) {
    log.warn('[update] failed to persist update ready state:', err)
  }
}

export function clearReadyState(): void {
  try {
    fs.unlinkSync(readyFile())
  } catch {
    // 文件不存在也算清理成功。
  }
}
