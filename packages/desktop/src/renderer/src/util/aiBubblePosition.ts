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
