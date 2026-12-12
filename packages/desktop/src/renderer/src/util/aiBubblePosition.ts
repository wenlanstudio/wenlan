export interface BubbleRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface BubblePoint {
  x: number
  y: number
}

// 选区浮层向上偏移 100%（transform: translate(-50%, -100%)），
// 水平居中于 (x, y) 上方；需留足顶距与左右边距避免贴边裁切或飞出可视区。
const BUBBLE_GAP = 6
const BUBBLE_TOP_CLEARANCE = 44
const BUBBLE_HORIZONTAL_MARGIN = 110

/**
 * 计算「问 AI」选区浮层的视口锚点：
 * - 普通短选区：停在选区顶部水平居中上方 6px（与既有行为一致）；
 * - 超长/超宽表格或部分滚出视口的选区：先与编辑器可视容器求交集，再将
 *   锚点钳位在可视容器安全范围内，确保浮层始终停在用户可见的选区上方。
 * - 选区完全滚出可视容器时返回 null（不显示）。
 */
export const computeAiBubblePosition = (
  selectionRect: BubbleRect,
  containerRect?: BubbleRect | null
): BubblePoint | null => {
  if (!selectionRect.width && !selectionRect.height) return null

  if (!containerRect || containerRect.width <= 0 || containerRect.height <= 0) {
    return {
      x: selectionRect.left + selectionRect.width / 2,
      y: selectionRect.top - BUBBLE_GAP
    }
  }

  const visLeft = Math.max(selectionRect.left, containerRect.left)
  const visRight = Math.min(selectionRect.right, containerRect.right)
  const visTop = Math.max(selectionRect.top, containerRect.top)
  const visBottom = Math.min(selectionRect.bottom, containerRect.bottom)

  if (visRight <= visLeft || visBottom <= visTop) {
    return null
  }

  const rawX = (visLeft + visRight) / 2
  const minX = containerRect.left + BUBBLE_HORIZONTAL_MARGIN
  const maxX = containerRect.right - BUBBLE_HORIZONTAL_MARGIN
  const x = minX <= maxX
    ? Math.min(Math.max(rawX, minX), maxX)
    : (containerRect.left + containerRect.right) / 2

  const minY = containerRect.top + BUBBLE_TOP_CLEARANCE
  const maxY = containerRect.bottom - BUBBLE_GAP
  const rawY = visTop - BUBBLE_GAP
  const y = minY <= maxY
    ? Math.min(Math.max(rawY, minY), maxY)
    : minY

  return { x, y }
}

export interface BubblePanelSize {
  width: number
  height: number
}

const clamp = (value: number, min: number, max: number): number =>
  min <= max ? Math.min(Math.max(value, min), max) : min

/**
 * 结果卡片的视口左上角：优先放到选区右侧，右侧放不下改左侧，再退到水平居中；
 * 纵向以选区锚点为中心，始终钳在视口内，避免 420×520 卡片被裁切。
 * 窄屏不走这里（由组件 CSS 固定定位占满可用宽度）。
 */
export const computeAiResultPanelPosition = (
  anchor: BubblePoint,
  panel: BubblePanelSize,
  viewport: BubblePanelSize,
  margin = 12
): BubblePoint => {
  const width = Math.min(Math.max(panel.width, 240), Math.max(viewport.width - margin * 2, 240))
  const height = Math.min(Math.max(panel.height, 160), Math.max(viewport.height - margin * 2, 160))
  const maxX = Math.max(margin, viewport.width - width - margin)
  const maxY = Math.max(margin, viewport.height - height - margin)

  let x = anchor.x + 24
  if (x + width > viewport.width - margin) x = anchor.x - width - 24
  if (x < margin) x = anchor.x - width / 2

  return {
    x: clamp(x, margin, maxX),
    y: clamp(anchor.y - height / 2, margin, maxY)
  }
}

/**
 * 拖动后的卡片左上角钳位：顶部留出 in-app title bar 高度，
 * 保证标题栏/拖拽手柄永远可点，也防止卡片被窗口边缘裁切。
 */
export const clampBubblePanelPosition = (
  position: BubblePoint,
  panel: BubblePanelSize,
  viewport: BubblePanelSize,
  topInset = 0,
  margin = 12
): BubblePoint => {
  const width = Math.min(Math.max(panel.width, 240), Math.max(viewport.width - margin * 2, 240))
  const height = Math.min(
    Math.max(panel.height, 160),
    Math.max(viewport.height - topInset - margin * 2, 160)
  )
  return {
    x: clamp(position.x, margin, Math.max(margin, viewport.width - width - margin)),
    y: clamp(position.y, topInset + margin, Math.max(topInset + margin, viewport.height - height - margin))
  }
}

/**
 * 缩放手柄的宽高钳位：以当前左上角为基准，不到越过视口右/下边缘；
 * 上限保持卡片不会铺满整屏，下限保证正文和追问框仍可用。
 */
export const clampBubblePanelSize = (
  requested: BubblePanelSize,
  position: BubblePoint,
  viewport: BubblePanelSize,
  topInset = 0,
  margin = 12
): BubblePanelSize => {
  const minWidth = 320
  const minHeight = 260
  const maxWidth = 720
  const maxHeight = 640
  const availableWidth = Math.max(minWidth, viewport.width - position.x - margin)
  const availableHeight = Math.max(
    minHeight,
    viewport.height - Math.max(position.y, topInset + margin) - margin
  )
  return {
    width: clamp(requested.width, minWidth, Math.min(maxWidth, availableWidth)),
    height: clamp(requested.height, minHeight, Math.min(maxHeight, availableHeight))
  }
}
