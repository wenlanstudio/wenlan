import { describe, it, expect } from 'vitest'
import { computeAiBubblePosition, type BubbleRect } from '../../../src/renderer/src/util/aiBubblePosition'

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
