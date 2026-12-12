import { describe, it, expect } from 'vitest'
import {
  computeAiBubblePosition,
  computeAiResultPanelPosition,
  clampBubblePanelPosition,
  clampBubblePanelSize,
  type BubbleRect
} from '../../../src/renderer/src/util/aiBubblePosition'

const rect = (left: number, top: number, width: number, height: number): BubbleRect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height
})

describe('computeAiBubblePosition', () => {
  const container = rect(200, 40, 900, 700) // right=1100, bottom=740

  it('centers 6px above a normal selection inside the viewport container', () => {
    const pos = computeAiBubblePosition(rect(400, 300, 200, 24), container)
    expect(pos).toEqual({ x: 500, y: 294 })
  })

  it('clamps y inside the container top when a tall table extends above the viewport', () => {
    // Selection starts far above the container (top=-200) and remains visible inside it.
    const pos = computeAiBubblePosition(rect(350, -200, 400, 600), container)
    expect(pos).toEqual({ x: 550, y: 84 }) // container.top (40) + 44
  })

  it('intersects horizontally and clamps x when a wide table overflows container bounds', () => {
    const pos = computeAiBubblePosition(rect(50, 250, 1400, 180), container)
    // Visible intersection spans [200, 1100] -> center 650, well within margins.
    expect(pos).toEqual({ x: 650, y: 244 })

    // Narrow visible sliver near the left edge is clamped to avoid left clipping.
    const edgePos = computeAiBubblePosition(rect(100, 250, 130, 40), container)
    expect(edgePos).toEqual({ x: 310, y: 244 }) // container.left (200) + 110
  })

  it('returns null when the selection is scrolled completely outside the container', () => {
    expect(computeAiBubblePosition(rect(300, -100, 200, 80), container)).toBeNull()
    expect(computeAiBubblePosition(rect(300, 800, 200, 80), container)).toBeNull()
  })

  it('centers inside narrow containers where margins exceed container width', () => {
    const narrow = rect(100, 40, 160, 500)
    const pos = computeAiBubblePosition(rect(110, 200, 40, 24), narrow)
    expect(pos).toEqual({ x: 180, y: 194 })
  })

  it('falls back to raw selection coordinates when no container rect is provided', () => {
    expect(computeAiBubblePosition(rect(100, 200, 80, 20), null)).toEqual({ x: 140, y: 194 })
  })

  it('returns null for a zero-sized selection rect', () => {
    expect(computeAiBubblePosition(rect(100, 200, 0, 0), container)).toBeNull()
  })
})

describe('computeAiResultPanelPosition', () => {
  const viewport = { width: 1000, height: 800 }
  const panel = { width: 420, height: 520 }

  it('places the panel to the right of the selection anchor', () => {
    expect(computeAiResultPanelPosition({ x: 300, y: 400 }, panel, viewport))
      .toEqual({ x: 324, y: 140 })
  })

  it('flips to the left and clamps inside the viewport near the right edge', () => {
    const pos = computeAiResultPanelPosition({ x: 950, y: 700 }, panel, viewport)
    expect(pos.x).toBe(506) // anchor.x - panel.width - 24
    expect(pos.y).toBe(268) // 800 - 520 - 12
  })

  it('shrinks the panel when the viewport cannot fit the preferred size', () => {
    const pos = computeAiResultPanelPosition({ x: 100, y: 100 }, panel, { width: 500, height: 400 })
    expect(pos.x).toBe(12)
    expect(pos.y).toBe(12)
  })
})

describe('clampBubblePanelPosition', () => {
  const viewport = { width: 1000, height: 800 }
  const panel = { width: 420, height: 520 }

  it('keeps a dragged panel below the title bar and inside all four edges', () => {
    expect(clampBubblePanelPosition({ x: 900, y: -200 }, panel, viewport, 32))
      .toEqual({ x: 568, y: 44 })
    expect(clampBubblePanelPosition({ x: -80, y: 900 }, panel, viewport, 32))
      .toEqual({ x: 12, y: 268 })
  })

  it('still clamps when the viewport is smaller than the preferred panel', () => {
    expect(clampBubblePanelPosition({ x: 800, y: 700 }, panel, { width: 500, height: 300 }, 32))
      .toEqual({ x: 68, y: 44 })
  })
})

describe('clampBubblePanelSize', () => {
  it('caps growth at the viewport edges from the current top-left anchor', () => {
    expect(clampBubblePanelSize(
      { width: 900, height: 900 },
      { x: 500, y: 200 },
      { width: 1000, height: 800 },
      32
    )).toEqual({ width: 488, height: 588 })
  })

  it('keeps the minimum usable size when shrinking far past the floor', () => {
    expect(clampBubblePanelSize(
      { width: 100, height: 100 },
      { x: 500, y: 200 },
      { width: 1000, height: 800 },
      32
    )).toEqual({ width: 320, height: 260 })
  })

  it('keeps a hard maximum on very large screens', () => {
    expect(clampBubblePanelSize(
      { width: 2000, height: 2000 },
      { x: 12, y: 44 },
      { width: 1920, height: 1080 },
      32
    )).toEqual({ width: 720, height: 640 })
  })
})
