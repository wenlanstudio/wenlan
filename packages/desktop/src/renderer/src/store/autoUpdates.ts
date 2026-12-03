import { defineStore } from 'pinia'
import { ref } from 'vue'
import notice from '../services/notification'

/**
 * 自动更新状态机（2026-12-03）。
 *
 * 下载由主进程在后台自动进行，渲染层不再弹「发现新版本，要下载吗」确认框，
 * 只把阶段 / 进度映射到左下角卡片与账号栏徽标，并暴露取消、重试、安装三个动作。
 */

export type UpdateStage =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'ready'
  | 'cancelled'
  | 'error'
  | 'slow'
  | 'save-data'

export interface UpdateProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

const EMPTY_PROGRESS: UpdateProgress = {
  percent: 0,
  transferred: 0,
  total: 0,
  bytesPerSecond: 0
}

interface PhasePayload {
  phase?: string
  version?: string
  source?: string
  reason?: string
}

const asRecord = (value: unknown): PhasePayload =>
  value && typeof value === 'object' ? (value as PhasePayload) : {}

export const useAutoUpdatesStore = defineStore('autoUpdates', () => {
  const stage = ref<UpdateStage>('idle')
  const version = ref('')
  const progress = ref<UpdateProgress>({ ...EMPTY_PROGRESS })
  const phaseText = ref('')
  const message = ref('')
  const cardOpen = ref(false)

  function cancel(): void {
    window.electron.ipcRenderer.send('mt::CANCEL_UPDATE')
  }

  function install(): void {
    window.electron.ipcRenderer.send('mt::INSTALL_UPDATE')
  }

  function retry(): void {
    stage.value = 'checking'
    message.value = ''
    progress.value = { ...EMPTY_PROGRESS }
    phaseText.value = '正在检查更新'
    window.electron.ipcRenderer.send('mt::RETRY_UPDATE')
  }

  function openCard(): void {
    cardOpen.value = true
  }

  function closeCard(): void {
    cardOpen.value = false
  }

  function LISTEN_FOR_UPDATE(): void {
    // 省流意图是唯一能跨平台拿到的「别下大文件」确定信号。
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection
    window.electron.ipcRenderer.send('mt::UPDATE_SAVE_DATA', connection?.saveData === true)

    window.electron.ipcRenderer.on('mt::UPDATE_PHASE', (_event, info) => {
      const payload = asRecord(info)
      if (payload.version) version.value = payload.version
      switch (payload.phase) {
        case 'checking':
          stage.value = 'checking'
          phaseText.value = '正在检查更新'
          break
        case 'available':
          phaseText.value = '发现新版本，准备下载'
          break
        case 'probing':
          phaseText.value = '正在检测网络'
          break
        case 'downloading':
          stage.value = 'downloading'
          phaseText.value = '正在后台下载更新'
          progress.value = { ...EMPTY_PROGRESS }
          break
        case 'switching':
          phaseText.value = '正在切换下载源'
          break
        case 'slow-network':
          stage.value = 'slow'
          message.value = payload.reason ?? '网络速度较慢，已暂缓下载'
          cardOpen.value = true
          break
        case 'save-data':
          stage.value = 'save-data'
          message.value = '系统启用了省流模式，已跳过自动下载'
          cardOpen.value = true
          break
        default:
          break
      }
    })

    window.electron.ipcRenderer.on('mt::UPDATE_PROGRESS', (_event, info) => {
      const payload = asRecord(info) as unknown as Partial<UpdateProgress>
      progress.value = {
        percent: Number(payload.percent) || 0,
        transferred: Number(payload.transferred) || 0,
        total: Number(payload.total) || 0,
        bytesPerSecond: Number(payload.bytesPerSecond) || 0
      }
      if (stage.value !== 'downloading') {
        stage.value = 'downloading'
        phaseText.value = '正在后台下载更新'
      }
    })

    window.electron.ipcRenderer.on('mt::UPDATE_READY', (_event, info) => {
      const payload = asRecord(info)
      version.value = payload.version ?? version.value
      stage.value = 'ready'
      phaseText.value = ''
      message.value = ''
      cardOpen.value = true
    })

    window.electron.ipcRenderer.on('mt::UPDATE_CANCELLED', () => {
      stage.value = 'cancelled'
      phaseText.value = ''
      cardOpen.value = true
    })

    window.electron.ipcRenderer.on('mt::UPDATE_ERROR', (_event, error) => {
      stage.value = 'error'
      message.value = String(error ?? '未知错误')
      cardOpen.value = true
      notice.notify({
        title: '更新',
        type: 'error',
        time: 10000,
        message: message.value
      })
    })

    window.electron.ipcRenderer.on('mt::UPDATE_NOT_AVAILABLE', (_event, info) => {
      stage.value = 'idle'
      cardOpen.value = false
      notice.notify({
        title: '暂无更新',
        type: 'primary',
        message: String(info ?? '')
      })
    })

    // 旧通道保留监听，避免旧事件把状态机带偏；不再弹确认框、不再回 NEED_UPDATE。
    window.electron.ipcRenderer.on('mt::UPDATE_AVAILABLE', () => {
      phaseText.value = '发现新版本，准备下载'
    })
    window.electron.ipcRenderer.on('mt::UPDATE_DOWNLOADED', () => {
      stage.value = 'ready'
      cardOpen.value = true
    })

    // 重启后拉回「已下载待安装」，否则徽标会消失而安装包还在缓存里。
    window.electron.ipcRenderer.send('mt::UPDATE_STATE_REQUEST')
  }

  return {
    stage,
    version,
    progress,
    phaseText,
    message,
    cardOpen,
    cancel,
    install,
    retry,
    openCard,
    closeCard,
    LISTEN_FOR_UPDATE
  }
})
