import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const {
  setFeedURLMock,
  checkForUpdatesMock,
  downloadUpdateMock,
  logMocks,
  tmpDirHolder
} = vi.hoisted(() => ({
  setFeedURLMock: vi.fn(),
  checkForUpdatesMock: vi.fn(),
  downloadUpdateMock: vi.fn(),
  logMocks: { info: vi.fn(), warn: vi.fn() },
  tmpDirHolder: { dir: '' }
}))

vi.mock('electron', () => ({
  app: {
    getPath: (_name: string) => tmpDirHolder.dir
  }
}))

vi.mock('electron-updater', () => ({
  autoUpdater: {
    setFeedURL: setFeedURLMock,
    checkForUpdates: checkForUpdatesMock,
    downloadUpdate: downloadUpdateMock
  }
}))

vi.mock('electron-log', () => ({
  default: {
    info: logMocks.info,
    warn: logMocks.warn
  }
}))

import {
  orderedCandidates,
  checkForUpdatesAcrossFeeds,
  downloadUpdateAcrossFeeds,
  cancelActiveDownload,
  isFeedChainRunning,
  isDownloadChainRunning,
  readReadyState,
  writeReadyState,
  clearReadyState
} from '../../../src/main/updateFeeds'

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

function stateFile(): string {
  return path.join(tmpDirHolder.dir, 'update-feed.json')
}

function readState(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as Record<string, unknown>
}

/** checkForUpdates 按 setFeedURL 最后一次收到的 url 决定成败：url 含 oss 字样
 *  时 reject（模拟 OSS 挂掉），否则 resolve 出"无更新"。 */
function stubUpdaterBehavior(opts: { ossRejects: boolean } = { ossRejects: true }): void {
  let currentUrl = ''
  setFeedURLMock.mockImplementation((options: { url?: string }) => {
    currentUrl = options?.url ?? ''
  })
  checkForUpdatesMock.mockImplementation(() => {
    if (opts.ossRejects && currentUrl.includes('oss-cn-qingdao')) {
      return Promise.reject(new Error('ETIMEDOUT (oss unreachable)'))
    }
    return Promise.resolve({ isUpdateAvailable: false, updateInfo: { version: '0' } })
  })
}

/** 让下载链里 setFeedURL 的 url 可被 downloadUpdateMock 读取。 */
function trackCurrentUrl(): void {
  setFeedURLMock.mockImplementation((options: { url?: string }) => {
    currentUrl = options?.url ?? ''
  })
}

let currentUrl = ''

describe('updateFeeds', () => {
  beforeEach(() => {
    tmpDirHolder.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wenlan-update-feeds-'))
    setFeedURLMock.mockReset()
    checkForUpdatesMock.mockReset()
    downloadUpdateMock.mockReset()
    currentUrl = ''
    logMocks.info.mockClear()
    logMocks.warn.mockClear()
  })

  afterEach(() => {
    fs.rmSync(tmpDirHolder.dir, { recursive: true, force: true })
    setPlatform('win32')
  })

  it('候选顺序：oss → github → ghproxy，oss 目录随平台', () => {
    setPlatform('win32')
    expect(orderedCandidates().map((c) => c.id)).toEqual(['oss', 'github', 'ghproxy'])
    expect((orderedCandidates()[0].options as { url: string }).url.endsWith('/win')).toBe(true)

    setPlatform('darwin')
    expect((orderedCandidates()[0].options as { url: string }).url.endsWith('/mac')).toBe(true)

    setPlatform('linux')
    expect((orderedCandidates()[0].options as { url: string }).url.endsWith('/linux')).toBe(true)
  })

  it('OSS 成功：链即停、lastGood 落盘、updateAvailable 透传', async() => {
    setPlatform('win32')
    stubUpdaterBehavior({ ossRejects: false })
    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })

    const result = await checkForUpdatesAcrossFeeds()

    expect(result).toEqual({ ok: true, source: 'oss', updateAvailable: true })
    expect(checkForUpdatesMock).toHaveBeenCalledTimes(1)
    expect(readState()).toEqual({ lastGood: 'oss' })
  })

  it('OSS 挂：自动换到 github 且 lastGood 记忆生效（下次 github 排最前）', async() => {
    setPlatform('win32')
    stubUpdaterBehavior({ ossRejects: true })

    const result = await checkForUpdatesAcrossFeeds()

    expect(result).toEqual({ ok: true, source: 'github', updateAvailable: false })
    expect(setFeedURLMock).toHaveBeenCalledTimes(2)
    expect(readState()).toEqual({ lastGood: 'github' })

    // 记忆生效：github 升到首位
    expect(orderedCandidates().map((c) => c.id)).toEqual(['github', 'oss', 'ghproxy'])
  })

  it('全部源失败：ok:false 且链旗标复位', async() => {
    setPlatform('win32')
    setFeedURLMock.mockImplementation(() => {})
    checkForUpdatesMock.mockRejectedValue(new Error('network dead'))

    const result = await checkForUpdatesAcrossFeeds()

    expect(result.ok).toBe(false)
    expect(checkForUpdatesMock).toHaveBeenCalledTimes(3)
    expect(isFeedChainRunning()).toBe(false)
  })

  it('链进行中 isFeedChainRunning 为真（error 监听靠它静默中间失败）', async() => {
    setPlatform('win32')
    checkForUpdatesMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          expect(isFeedChainRunning()).toBe(true)
          resolve({ isUpdateAvailable: false, updateInfo: { version: '0' } })
        })
    )
    expect(isFeedChainRunning()).toBe(false)
    await checkForUpdatesAcrossFeeds()
    expect(isFeedChainRunning()).toBe(false)
  })

  // ---------------------------------------------------------------
  // 下载链：检查只证明「清单可达」，真正能下到包才算成功。
  // ---------------------------------------------------------------

  it('OSS 清单在但安装包 404：自动换 GitHub，坏源降权排到末尾', async() => {
    setPlatform('win32')
    // 检查阶段：OSS latest.yml 200 → 提示「发现新版本」
    stubUpdaterBehavior({ ossRejects: false })
    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })
    expect((await checkForUpdatesAcrossFeeds()).ok).toBe(true)

    // 下载阶段：OSS 的 exe 404，GitHub 正常
    trackCurrentUrl()
    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })
    downloadUpdateMock.mockImplementation(() =>
      currentUrl.includes('oss-cn-qingdao')
        ? Promise.reject(new Error('404 Not Found'))
        : Promise.resolve(['/tmp/wenlan-setup.exe'])
    )

    const result = await downloadUpdateAcrossFeeds()

    expect(result).toEqual({ ok: true, source: 'github' })
    expect(downloadUpdateMock).toHaveBeenCalledTimes(2)
    // 换源必须重新 checkForUpdates：检查阶段 1 次 + 下载阶段 2 次
    expect(checkForUpdatesMock).toHaveBeenCalledTimes(3)
    expect(readState().lastGood).toBe('github')
    expect(typeof (readState().degraded as Record<string, number>).oss).toBe('number')
    // 降权优先于 lastGood：OSS 排到所有健康源之后
    expect(orderedCandidates().map((c) => c.id)).toEqual(['github', 'ghproxy', 'oss'])
    expect(isDownloadChainRunning()).toBe(false)
  })

  it('下载成功解除该源降权并记为 lastGood', async() => {
    setPlatform('win32')
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ lastGood: 'github', degraded: { oss: Date.now() } })
    )
    trackCurrentUrl()
    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })
    await checkForUpdatesAcrossFeeds() // activeFeed = github（OSS 仍被降权）

    // 健康源都失败，被降权的 OSS 反而恢复可用
    downloadUpdateMock.mockImplementation(() =>
      currentUrl.includes('oss-cn-qingdao')
        ? Promise.resolve(['/tmp/wenlan-setup.exe'])
        : Promise.reject(new Error('still down'))
    )

    const result = await downloadUpdateAcrossFeeds()

    expect(result).toEqual({ ok: true, source: 'oss' })
    expect(readState().lastGood).toBe('oss')
    expect((readState().degraded as Record<string, number> | undefined)?.oss).toBeUndefined()
  })

  it('降权 24 小时后自动恢复，避免 OSS 修好后被永久拉黑', () => {
    setPlatform('win32')
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({
        lastGood: 'github',
        degraded: { oss: Date.now() - 25 * 60 * 60 * 1000 }
      })
    )
    expect(orderedCandidates().map((c) => c.id)).toEqual(['github', 'oss', 'ghproxy'])
  })

  it('全部源下载失败：ok:false、逐源降权、下载链旗标复位', async() => {
    setPlatform('win32')
    stubUpdaterBehavior({ ossRejects: false })
    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })
    await checkForUpdatesAcrossFeeds()

    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })
    downloadUpdateMock.mockRejectedValue(new Error('404 Not Found'))

    const result = await downloadUpdateAcrossFeeds()

    expect(result.ok).toBe(false)
    expect(downloadUpdateMock).toHaveBeenCalledTimes(3)
    const degraded = readState().degraded as Record<string, number>
    expect(Object.keys(degraded).sort()).toEqual(['ghproxy', 'github', 'oss'])
    expect(isDownloadChainRunning()).toBe(false)
  })

  it('下载链期间 isDownloadChainRunning 为真（事件监听靠它静默重复弹窗）', async() => {
    setPlatform('win32')
    checkForUpdatesMock.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '9' } })
    downloadUpdateMock.mockImplementation(() => {
      expect(isDownloadChainRunning()).toBe(true)
      return Promise.resolve(['/tmp/wenlan-setup.exe'])
    })

    expect(isDownloadChainRunning()).toBe(false)
    const result = await downloadUpdateAcrossFeeds()
    expect(result.ok).toBe(true)
    expect(isDownloadChainRunning()).toBe(false)
  })

  // ---------------------------------------------------------------
  // 用户主动取消 / 网络门控 / 待安装状态（2026-12-03 自动更新）
  // ---------------------------------------------------------------

  it('用户取消下载：整链停止、不把取消误判成源故障降权', async() => {
    setPlatform('win32')
    checkForUpdatesMock.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: '9' }
    })
    downloadUpdateMock.mockImplementation(() => {
      cancelActiveDownload()
      return Promise.reject(new Error('cancelled'))
    })

    const result = await downloadUpdateAcrossFeeds()

    expect(result.ok).toBe(false)
    expect(result.cancelled).toBe(true)
    // 关键：取消不能被循环当成「这个源坏了」继续试 github / ghproxy
    expect(downloadUpdateMock).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(stateFile())).toBe(false)
    expect(isDownloadChainRunning()).toBe(false)
  })

  it('小包试探判定网络过慢：整体延后，不写降权也不启动下载', async() => {
    setPlatform('win32')
    checkForUpdatesMock.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: {
        version: '9',
        files: [{ url: 'https://example.com/wenlan-setup.exe' }]
      }
    })
    const probe = vi.fn().mockResolvedValue({ ok: true, kbps: 50 })

    const result = await downloadUpdateAcrossFeeds({ probe, minSpeedKbps: 150 })

    expect(result.ok).toBe(false)
    expect(result.slowNetwork).toBe(true)
    expect(probe).toHaveBeenCalledWith('https://example.com/wenlan-setup.exe')
    expect(downloadUpdateMock).not.toHaveBeenCalled()
    expect(fs.existsSync(stateFile())).toBe(false)
    expect(isDownloadChainRunning()).toBe(false)
  })

  it('已下载待安装状态可写、可读、可清（重启后徽标还原）', () => {
    expect(readReadyState()).toBeNull()
    writeReadyState({ version: '1.4.5', source: 'github', downloadedAt: 123 })
    expect(readReadyState()).toEqual({
      version: '1.4.5',
      source: 'github',
      downloadedAt: 123
    })
    clearReadyState()
    expect(readReadyState()).toBeNull()
  })
})
