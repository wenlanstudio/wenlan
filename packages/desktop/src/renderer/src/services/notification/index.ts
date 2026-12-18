import template from './index.html?raw'
import { getUniqueId } from '../../util'
import { sanitize, EXPORT_DOMPURIFY_CONFIG } from '../../util/dompurify'
import './index.css'

export type NotificationType = 'primary' | 'error' | 'warning' | 'info'

const BASE_Z_INDEX = 10100

const INON_HASH: Record<NotificationType, string> = {
  primary: 'icon-message',
  error: 'icon-error',
  warning: 'icon-warn',
  info: 'icon-info'
}
const TYPE_HASH: Record<NotificationType, string> = {
  primary: 'mt-primary',
  error: 'mt-error',
  warning: 'mt-warn',
  info: 'mt-info'
}

/**
 * A notice without a title used to reserve an empty title row and push the
 * message to the bottom. Put the message in the headline slot instead, so the
 * icon and text share one balanced row (`.mt-inline` hides the body).
 */
const fillTemplate = (type: NotificationType, title: string, message: string): string => {
  const safeTitle = sanitize(title, EXPORT_DOMPURIFY_CONFIG)
  const safeMessage = sanitize(message, EXPORT_DOMPURIFY_CONFIG)
  const inline = !safeTitle.trim()

  return template
    .replace(/\{\{icon\}\}/, INON_HASH[type])
    .replace(/\{\{headline\}\}/, inline ? safeMessage : safeTitle)
    .replace(/\{\{message\}\}/, inline ? '' : safeMessage)
}

export interface NotifyAction {
  label: string
  onClick: () => void
  /** 点击后是否关闭通知；默认保留（用户主动关闭）。 */
  closeAfterClick?: boolean
}

export interface NotifyOptions {
  time?: number
  title?: string
  message?: string
  type?: NotificationType
  showConfirm?: boolean
  /** 点通知本体是否关闭；false 时只能点 ×（常驻错误提示用）。默认 true。 */
  dismissOnClick?: boolean
  /** 正文布局；balanced = 保持左对齐，但左右等距留白。默认 default。 */
  contentLayout?: 'default' | 'balanced'
  /** 自定义操作按钮（如「打开文件位置」）；按钮点击不冒泡到通知的关闭逻辑。 */
  actions?: NotifyAction[]
}

interface NoticeCacheEntry {
  remove: () => void
}

interface NotificationService {
  name: string
  noticeCache: Record<string, NoticeCacheEntry>
  clear(): void
  notify(opts: NotifyOptions): Promise<void>
}

const notification: NotificationService = {
  name: 'notify',
  noticeCache: {} as Record<string, NoticeCacheEntry>,
  clear() {
    Object.keys(this.noticeCache).forEach((key) => {
      this.noticeCache[key].remove()
    })
  },
  notify({
    time = 10000,
    title = '',
    message = '',
    type = 'primary', // primary, error, warning or info
    showConfirm = false,
    actions = [],
    dismissOnClick = true,
    contentLayout = 'default'
  }: NotifyOptions): Promise<void> {
    let rs: (() => void) | undefined
    let rj: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | null = null
    const id = getUniqueId()

    const fragment = document.createElement('div')
    fragment.innerHTML = fillTemplate(type, title, message)

    const noticeContainer = fragment.querySelector('.mt-notification') as HTMLElement
    const bgNotice = noticeContainer.querySelector('.notice-bg') as HTMLElement
    const contentContainer = noticeContainer.querySelector('.content') as HTMLElement
    const fluent = noticeContainer.querySelector('.fluent') as HTMLElement
    const close = noticeContainer.querySelector('.close') as HTMLElement
    const actionsContainer = noticeContainer.querySelector('.actions') as HTMLElement
    let target: HTMLElement = noticeContainer

    // No title: message becomes the headline, body row is hidden by `.mt-inline`.
    if (!title.trim()) noticeContainer.classList.add('mt-inline')

    // 常驻通知（time <= 0）：关闭按钮常显，否则它只在 hover 时出现，用户不知道怎么关。
    if (typeof time !== 'number' || time <= 0) {
      noticeContainer.classList.add('mt-persistent')
    }

    // 动作按钮用 DOM API 创建（label 走 textContent，不拼进 innerHTML 避免注入）。
    // 点击必须 stopPropagation：showConfirm=false 时 target 就是整个 noticeContainer，
    // 不拦截会把通知一起关掉，用户看不到「已保存」的 persisted 状态。
    const actionCleanups: Array<() => void> = []
    for (const action of actions) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'notice-action'
      btn.textContent = action.label
      const click = (event: MouseEvent): void => {
        event.preventDefault()
        event.stopPropagation()
        action.onClick()
        if (action.closeAfterClick) notification.noticeCache[id]?.remove()
      }
      btn.addEventListener('click', click)
      actionsContainer.appendChild(btn)
      actionCleanups.push(() => btn.removeEventListener('click', click))
    }

    if (actions.length > 0) {
      // 有动作按钮时让消息文本可收缩，否则固定 width:100% 会把按钮挤出可视区。
      noticeContainer.classList.add('mt-has-actions')
    }

    if (showConfirm) {
      noticeContainer.classList.add('mt-confirm')
      target = noticeContainer.querySelector('.confirm') as HTMLElement
    }

    noticeContainer.classList.add(TYPE_HASH[type])
    contentContainer.classList.add(TYPE_HASH[type])
    bgNotice.classList.add(TYPE_HASH[type])
    if (contentLayout === 'balanced') noticeContainer.classList.add('mt-balanced')

    const setCloseTimer = (): void => {
      if (typeof time === 'number' && time > 0) {
        timer = setTimeout(() => {
          remove()
        }, time)
      }
    }

    const mousemoveHandler = (event: MouseEvent): void => {
      const { left, top } = noticeContainer.getBoundingClientRect()
      const x = event.pageX
      const y = event.pageY
      fluent.style.left = x - left + 'px'
      fluent.style.top = y - top + 'px'
      fluent.style.opacity = '1'
      fluent.style.height = noticeContainer.offsetHeight * 2 + 'px'
      fluent.style.width = noticeContainer.offsetHeight * 2 + 'px'

      if (timer) clearTimeout(timer)
    }

    const mouseleaveHandler = (_event: MouseEvent): void => {
      fluent.style.opacity = '0'
      fluent.style.height = noticeContainer.offsetHeight * 4 + 'px'
      fluent.style.width = noticeContainer.offsetHeight * 4 + 'px'

      if (timer) clearTimeout(timer)
      setCloseTimer()
    }

    const clickHandler = (event: MouseEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      remove()
      if (rs) rs()
    }

    const closeHandler = (event: MouseEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      remove()
      if (rj) rj()
    }

    // Newest on top, and the whole stack above every overlay in the app — a
    // notification is the only channel for reporting a failure. Keep in step
    // with `.mt-notification` in index.css.
    const rePositionNotices = (): void => {
      const notices = document.querySelectorAll('.mt-notification')
      let i
      let hx = 0
      const len = notices.length
      for (i = 0; i < len; i++) {
        const el = notices[i] as HTMLElement
        el.style.transform = `translate(0, -${hx}px)`
        el.style.zIndex = String(BASE_Z_INDEX - i)
        hx += el.offsetHeight + 10
      }
    }

    const remove = (): void => {
      fluent.style.filter = 'blur(10px)'
      fluent.style.opacity = '0'
      fluent.style.height = noticeContainer.offsetHeight * 5 + 'px'
      fluent.style.width = noticeContainer.offsetHeight * 5 + 'px'

      noticeContainer.style.opacity = '0'
      noticeContainer.style.right = '-400px'

      setTimeout(() => {
        noticeContainer.removeEventListener('mousemove', mousemoveHandler)
        noticeContainer.removeEventListener('mouseleave', mouseleaveHandler)
        if (dismissOnClick) target.removeEventListener('click', clickHandler)
        close.removeEventListener('click', closeHandler)
        actionCleanups.forEach((cleanup) => cleanup())
        noticeContainer.remove()
        rePositionNotices()
        if (notification.noticeCache[id]) {
          delete notification.noticeCache[id]
        }
      }, 100)
    }

    notification.noticeCache[id] = { remove }

    noticeContainer.addEventListener('mousemove', mousemoveHandler)
    noticeContainer.addEventListener('mouseleave', mouseleaveHandler)
    if (dismissOnClick) target.addEventListener('click', clickHandler)
    close.addEventListener('click', closeHandler)

    setTimeout(() => {
      bgNotice.style.width = noticeContainer.offsetWidth * 3.5 + 'px'
      bgNotice.style.height = noticeContainer.offsetWidth * 3.5 + 'px'
      rePositionNotices()
    }, 50)

    setCloseTimer()

    document.body.prepend(noticeContainer, document.body.firstChild as Node)
    // Measure after insertion: the detached fragment reports 0 height, which
    // used to leave the hover glow at zero size.
    const noticeHeight = noticeContainer.offsetHeight
    fluent.style.height = noticeHeight * 2 + 'px'
    fluent.style.width = noticeHeight * 2 + 'px'

    return new Promise<void>((resolve, reject) => {
      rs = resolve
      rj = reject
    })
  }
}

export default notification
