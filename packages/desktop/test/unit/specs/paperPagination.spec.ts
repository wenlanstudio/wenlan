import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  paginateBlocks,
  paginateBlocksV2,
  measurePaperBlocksV2,
  lineBandOffsets,
  parsePaperGeometry,
  parseDeclaredPaperSize,
  parsePaperTheme,
  type PaperBlockBox,
  type PaperBlockBoxV2
} from '@/util/paperPagination'

// `@/util/pdf` 在加载时读 `window.path`（preload 桥），vitest 环境需先补桩。
vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: { path?: { sep: string; join: (...p: string[]) => string } }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', join: (...p: string[]) => p.join('/') }
})

// keep-together 贪心分页（视图模型 §5 / M2）。y 坐标以内容盒顶为 0。
const block = (tag: string, top: number, bottom: number): PaperBlockBox => ({ tag, top, bottom })

describe('paginateBlocks (keep-together greedy)', () => {
  it('empty document → one page, no seams', () => {
    const r = paginateBlocks([], 1000)
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)
  })

  it('blocks fitting one page → no seams', () => {
    const r = paginateBlocks([block('p', 0, 400), block('p', 410, 800)], 1000)
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)
    expect(r.lastBadgeY).toBe(828)
  })

  it('a block crossing the boundary is pushed whole (seam at gap middle)', () => {
    // H=1000；块2 底 1200 越页 → 推下页，缝落 500..510 间隙中点。
    const r = paginateBlocks([block('p', 0, 500), block('p', 510, 1200)], 1000)
    expect(r.seams).toEqual([{ y: 505, crossed: false }])
    expect(r.pageCount).toBe(2)
  })

  it('exact fill does not create a seam', () => {
    // 块2 底恰好 = 页内容高。
    const r = paginateBlocks([block('p', 0, 500), block('p', 510, 1000)], 1000)
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)
  })

  it('a heading stranded at page bottom moves with its next block (break-after:avoid)', () => {
    // h2 放得下（底 900 ≤ 1000）但下一块放不下（底 1420 > 1000）且下一块
    // 单独能随标题成页（500 + 20 + 500 = 1020？——推下后标题页内 0..390、
    // 下一块 410..910 ≤ 1000 放得下）→ 标题一并推下页，此后无二缝。
    const r = paginateBlocks(
      [block('p', 0, 500), block('h2', 510, 900), block('p', 920, 1420)],
      1000
    )
    expect(r.seams).toEqual([{ y: 505, crossed: false }])
    expect(r.pageCount).toBe(2)
  })

  it('heading + next that fits both stay (no seam)', () => {
    // h2 与下一块都在页内（nextEnd = 700 + 20 + 260 = 980 ≤ 1000）。
    const r = paginateBlocks(
      [block('p', 0, 500), block('h2', 510, 700), block('p', 720, 980)],
      1000
    )
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)
  })

  it('an oversized block is crossed by window-boundary seams (dashed through)', () => {
    // H=100；首块 0..60；超整页块 80..330（高 250）：页内起点 60+20=80，
    // 端点 330 → 缝在 100、200、300（相对内容顶）。
    const r = paginateBlocks([block('p', 0, 60), block('pre', 80, 330)], 100)
    expect(r.seams).toEqual([
      { y: 100, crossed: true },
      { y: 200, crossed: true },
      { y: 300, crossed: true }
    ])
    expect(r.pageCount).toBe(4)
  })

  it('an oversized block exactly filling windows leaves a fresh page (gap truncated)', () => {
    // H=100；首块即超整页 0..200：缝 100；端点 200 整除 → 下一页全新，
    // 后续块作为页首块缝上间隙截断（top 210 的 10px 间隙不计）。
    const r = paginateBlocks([block('table', 0, 200), block('p', 210, 230)], 100)
    expect(r.seams).toEqual([{ y: 100, crossed: true }])
    expect(r.pageCount).toBe(2)
  })

  it('a gap that reaches past the boundary pushes before crossing', () => {
    // H=100；前块底 90、超整页块顶 100（间隙 10 到达页界）→ 先推（缝 95），
    // 再从新页 0 起穿缝：100..450 内缝 100/200/300/400？——注意推下后块
    // 高 350，缝在 100、200、300。
    const r = paginateBlocks([block('p', 0, 60), block('p', 70, 90), block('pre', 100, 450)], 100)
    expect(r.seams).toEqual([
      { y: 95, crossed: false },
      { y: 200, crossed: true },
      { y: 300, crossed: true },
      { y: 400, crossed: true }
    ])
    expect(r.pageCount).toBe(5)
  })

  it('pushed block starts its page with truncated gap (fit = height only)', () => {
    // H=100；块2 被推（顶 90+高 15 → 底 105 越页）；块3 顶 125：新页内
    // 起点 = 15（块2 高），+10 间隙 = 25，底 45 ≤ 100 → 同页。
    const r = paginateBlocks([block('p', 0, 80), block('p', 90, 105), block('p', 125, 145)], 100)
    expect(r.seams).toEqual([{ y: 85, crossed: false }])
    expect(r.pageCount).toBe(2)
  })
})

// —— 卡网格推挤级联（纸姿态，M3.5 切片 B）。 ——
describe('paginateBlocks pageStarts (push targets)', () => {
  it('every seam opens a page whose first block is recorded', () => {
    // H=1000；块2 越页被推（缝 505）→ 页 1 首块 = 块 1。
    const r = paginateBlocks([block('p', 0, 500), block('p', 510, 1200)], 1000)
    expect(r.pageStarts).toEqual([0, 1])
    expect(r.pageStarts).toHaveLength(r.pageCount)
  })

  it('crossed pages start mid-block (-1, no block boundary to push)', () => {
    // H=100；超整页块 80..330 穿出缝 100/200/300 → 页 1..3 均记 -1。
    const r = paginateBlocks([block('p', 0, 60), block('pre', 80, 330)], 100)
    expect(r.pageStarts).toEqual([0, -1, -1, -1])
    expect(r.pageStarts).toHaveLength(r.pageCount)
  })

  it('forced break and heading-avoid record their opening block', () => {
    const marker = { tag: 'figure', top: 100, bottom: 120, isPagebreak: true } as PaperBlockBox
    const r1 = paginateBlocks([block('p', 0, 90), marker, block('p', 130, 500)], 1000)
    expect(r1.pageStarts).toEqual([0, 2])

    // 标题回避：缝开在 h2（块 1）。
    const r2 = paginateBlocks(
      [block('p', 0, 500), block('h2', 510, 900), block('p', 920, 1420)],
      1000
    )
    expect(r2.pageStarts).toEqual([0, 1])
  })

  it('exact-fill oversized end keeps the pinned model (next block joins the crossed page)', () => {
    // H=100；超整页块恰好填满窗口（端点整除）：现行模型不给缝（spec 钉死），
    // 后块留在穿缝开的页里 → 该页首块记 -1。
    const r = paginateBlocks([block('table', 0, 200), block('p', 210, 230)], 100)
    expect(r.seams).toEqual([{ y: 100, crossed: true }])
    expect(r.pageStarts).toEqual([0, -1])
  })
})

// —— 卡网格推挤级联（computePagePushes）已随纸叶改真分片投影退役
//    （A″ 裁决 / M4.3b），其单测一并移除；实现见 git 历史（M3.5 切片 B）。 ——

// —— v2 行级拟合（M4.3a：段落切行 widow/orphan、表格行切+续表表头）——
describe('paginateBlocksV2 (line-level fragmentation)', () => {
  const v2 = (
    tag: string,
    top: number,
    bottom: number,
    extra: Partial<PaperBlockBoxV2> = {}
  ): PaperBlockBoxV2 => ({
    tag,
    top,
    bottom,
    ...extra
  })

  it('无子结构块照 v1 keep-together', () => {
    const r = paginateBlocksV2([v2('p', 0, 500), v2('p', 510, 1200)], 1000)
    expect(r.seams).toEqual([{ y: 505, crossed: false, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  it('段落放得下不切；容量切受 widows 收口（缝落行界，split.keep 记行数）', () => {
    // H=200；段 9 行×20（top 70..250），room = 130 → maxFit 6、maxKeep 7 → keep 6。
    const r = paginateBlocksV2(
      [v2('p', 0, 60), v2('p', 70, 250, { lines: Array.from({ length: 9 }, () => 20) })],
      200
    )
    expect(r.seams).toEqual([
      { y: 190, crossed: false, split: { block: 1, kind: 'lines', keep: 6 } }
    ])
    expect(r.pageCount).toBe(2)
    // 后续块从续行的余量起（tail 高 3 行 = 60，+10 间隙）。
    const r2 = paginateBlocksV2(
      [
        v2('p', 0, 60),
        v2('p', 70, 250, { lines: Array.from({ length: 9 }, () => 20) }),
        v2('p', 260, 300)
      ],
      200
    )
    expect(r2.seams).toEqual([
      { y: 190, crossed: false, split: { block: 1, kind: 'lines', keep: 6 } }
    ])
    expect(r2.pageCount).toBe(2)
  })

  it('3 行段内切必违约 → 整段推下页（缝落块间）', () => {
    const r = paginateBlocksV2([v2('p', 0, 150), v2('p', 160, 220, { lines: [20, 20, 20] })], 200)
    expect(r.seams).toEqual([{ y: 155, crossed: false, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  it('超整页段在页顶容量切（widows 可满足 → at，非穿缝）', () => {
    // H=200；15 行×20 = 300：首页留 10 行（容量 200 = 恰 10 行），余 5 行进次页。
    const r = paginateBlocksV2(
      [v2('p', 0, 300, { lines: Array.from({ length: 15 }, () => 20) }), v2('p', 310, 350)],
      200
    )
    expect(r.seams).toEqual([
      { y: 200, crossed: false, split: { block: 0, kind: 'lines', keep: 10 } }
    ])
    expect(r.pageCount).toBe(2)
  })

  it('表格行切 + 续表表头每页占一份（缝落行界）', () => {
    // H=200；表头 20 + 5 行×30 = 170。room = 130 → availBody 110 → keep 3；
    // 余 2 行在次页（headH + 60 = 80 账目）。
    const r = paginateBlocksV2(
      [
        v2('p', 0, 60),
        v2('table', 70, 240, { table: { headH: 20, rowHeights: [30, 30, 30, 30, 30] } }),
        v2('p', 250, 290)
      ],
      200
    )
    expect(r.seams).toEqual([
      { y: 180, crossed: false, split: { block: 1, kind: 'table-rows', keep: 3 } }
    ])
    expect(r.pageCount).toBe(2)
  })

  it('超页表跨多页（每道续缝记累计行数）', () => {
    // H=200；表头 20 + 5 行×60 = 320 > 200（超页），行容忍（60 ≤ 180）。
    // 首页 3 行（180 = availBody 恰满）→ 次页 2 行。缝 y = 20+180 = 200。
    const r = paginateBlocksV2(
      [v2('table', 0, 320, { table: { headH: 20, rowHeights: [60, 60, 60, 60, 60] } })],
      200
    )
    expect(r.seams).toEqual([
      { y: 200, crossed: false, split: { block: 0, kind: 'table-rows', keep: 3 } }
    ])
    expect(r.pageCount).toBe(2)
  })

  it('本页容不下表头+一行（表非超页）→ 整表推下页', () => {
    const r = paginateBlocksV2(
      [v2('p', 0, 160), v2('table', 170, 340, { table: { headH: 20, rowHeights: [50, 50, 50] } })],
      200
    )
    expect(r.seams).toEqual([{ y: 165, crossed: false, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  it('单行高过页内容高 − 表头 → 整表降级穿缝（v1 语义）', () => {
    const r = paginateBlocksV2(
      [v2('table', 0, 290, { table: { headH: 10, rowHeights: [250, 30] } })],
      200
    )
    expect(r.seams).toEqual([{ y: 200, crossed: true, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  // —— 子单元切（#7：列表 li / 引用子块，仅单元界可切）——
  it('列表放得下不切；装不下在 li 界切（缝落 li 顶，split.keep 记 li 数）', () => {
    // H=200；ul 70..180（高 110）≈ kids 5×… 首末含 ul 上下 padding：
    // [30,20,20,20,20]（sum 110）。room = 130 → 全放下。
    const kids = [30, 20, 20, 20, 20]
    const r = paginateBlocksV2([v2('p', 0, 60), v2('ul', 70, 180, { kids })], 200)
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)

    // 装不下：前块占 150，room = 40 → keep 1（30 ≤ 40，+20=50 > 40）。
    const r2 = paginateBlocksV2([v2('p', 0, 150), v2('ul', 160, 270, { kids })], 200)
    expect(r2.seams).toEqual([
      { y: 190, crossed: false, split: { block: 1, kind: 'kids', keep: 1 } }
    ])
    expect(r2.pageCount).toBe(2)
    // 后续块从末段余量起（tail = 4×20 = 80，+10 间隙 +40 块高 = 130 ≤ 200）。
    const r3 = paginateBlocksV2(
      [v2('p', 0, 150), v2('ul', 160, 270, { kids }), v2('p', 280, 320)],
      200
    )
    expect(r3.seams).toEqual([
      { y: 190, crossed: false, split: { block: 1, kind: 'kids', keep: 1 } }
    ])
    expect(r3.pageCount).toBe(2)
  })

  it('本页连首单元都容不下（块非超页）→ 整块推下页（v1 keep-together 同款）', () => {
    const r = paginateBlocksV2([v2('p', 0, 160), v2('ul', 170, 340, { kids: [90, 40, 40] })], 200)
    expect(r.seams).toEqual([{ y: 165, crossed: false, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  it('超页列表跨多页（每道续缝记累计 li 数）', () => {
    // H=200；ul 0..500（kids 5×100）→ 首页 2 单元（200）→ 逐页 2、末页 1：
    // 缝 200/400。
    const r = paginateBlocksV2([v2('ul', 0, 500, { kids: [100, 100, 100, 100, 100] })], 200)
    expect(r.seams).toEqual([
      { y: 200, crossed: false, split: { block: 0, kind: 'kids', keep: 2 } },
      { y: 400, crossed: false, split: { block: 0, kind: 'kids', keep: 4 } }
    ])
    expect(r.pageCount).toBe(3)
  })

  it('超页单元（单个 li 高过一整页）→ 整块降级穿缝（v1 语义）', () => {
    const r = paginateBlocksV2([v2('ul', 0, 290, { kids: [250, 40] })], 200)
    expect(r.seams).toEqual([{ y: 200, crossed: true, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  it('代码块行带与段落同路：行界切（split.kind = lines）', () => {
    // H=200；pre 110..222（高 112）行带含上下 padding（边界法）：
    // [26,20,20,20,26]。前块占 100 → startLocal 110、room 90：
    // maxFit 4、widows 收口 keep 3 → 缝 y = 110 + 66 = 176。
    const lines = [26, 20, 20, 20, 26]
    const r = paginateBlocksV2([v2('p', 0, 100), v2('pre', 110, 222, { lines })], 200)
    expect(r.seams).toEqual([
      { y: 176, crossed: false, split: { block: 1, kind: 'lines', keep: 3 } }
    ])
    expect(r.pageCount).toBe(2)
  })
})

// 裁剪窗的行带累计表：末段 to === n 必须取得到块底，否则窗高变 NaNpx
// 退回 auto（整块高），下一页多出一整截空白（代码块跨页空白回归）。
describe('lineBandOffsets (fragmentLines window heights)', () => {
  it('长度 n+1，末项 = 全部行带之和', () => {
    const lines = [26, 20, 20, 20, 26]
    const offsets = lineBandOffsets(lines)
    expect(offsets).toEqual([0, 26, 46, 66, 86, 112])
    expect(offsets).toHaveLength(lines.length + 1)
    expect(offsets[lines.length]).toBe(112)
  })

  it('末段窗高与续片位移都由同一张表给出（不产生 NaN）', () => {
    const lines = [26, 20, 20, 20, 26]
    const offsets = lineBandOffsets(lines)
    const keep = 3
    const start = offsets[keep]
    const end = offsets[lines.length]
    expect(start).toBe(66) // 续片 translateY(-66px)
    expect(end).toBe(112) // 末段的 to === n 也取得到块底
    expect((end ?? 0) - (start ?? 0)).toBe(46) // 末窗 46px
    expect(Number.isNaN((end ?? 0) - (start ?? 0))).toBe(false)
  })

  it('空行带序列仍给出 [0]', () => {
    expect(lineBandOffsets([])).toEqual([0])
  })
})

// 量测端：纸面 CSS 给列组出 flex（不是 display:contents），组必须作为一个
// band 块整体进分页，而不是被 flowBlocksOf 展开或被零高跳过。
it('measurePaperBlocksV2 keeps a real column group as one band block', () => {
  const container = document.createElement('div')
  container.className = 'mu-container'
  const group = document.createElement('div')
  group.className = 'mu-columns'
  group.style.display = 'flex' // paperLens.css 在量测宿主/页卡上给的计算值
  const column = document.createElement('div')
  column.className = 'mu-column'
  column.style.display = 'flex'
  column.appendChild(document.createElement('p'))
  group.appendChild(column)
  container.appendChild(group)
  document.body.appendChild(container)
  const box = (top: number, bottom: number) =>
    ({ top, bottom, height: bottom - top }) as unknown as DOMRect
  Object.defineProperty(container, 'getBoundingClientRect', { value: () => box(0, 1000) })
  Object.defineProperty(group, 'getBoundingClientRect', { value: () => box(20, 320) })

  const m = measurePaperBlocksV2(container)
  const first = m.blocks[0]
  expect(m.blocks).toHaveLength(1)
  expect(first?.tag).toBe('div')
  expect(first?.band).toEqual({ height: 300 })
  container.remove()
})

// 分栏组（纸面真双栏）：并排的栏不能拆成顺序块流，按垂直横带逐页裁切。
describe('paginateBlocksV2 column bands (paper leaf renders real columns)', () => {
  const v2 = (
    tag: string,
    top: number,
    bottom: number,
    extra: Partial<PaperBlockBoxV2> = {}
  ): PaperBlockBoxV2 => ({ tag, top, bottom, ...extra })
  const H = 200

  it('一页放得下的栏组整块落地，不产生碎带', () => {
    const r = paginateBlocksV2([v2('div', 0, 150, { band: { height: 150 } })], H)
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)
  })

  it('未超页但本页余量不足 → 整组推下页（缝落块间，非横带切）', () => {
    const r = paginateBlocksV2(
      [v2('p', 0, 100), v2('div', 110, 260, { band: { height: 150 } })],
      H
    )
    expect(r.seams).toEqual([{ y: 105, crossed: false, split: undefined }])
    expect(r.pageCount).toBe(2)
  })

  it('超页栏组逐页切横带，split.keep 记累计视觉 px', () => {
    const r = paginateBlocksV2([v2('div', 0, 450, { band: { height: 450 } })], H)
    expect(r.seams).toEqual([
      { y: 200, crossed: false, split: { block: 0, kind: 'band', keep: 200 } },
      { y: 400, crossed: false, split: { block: 0, kind: 'band', keep: 400 } }
    ])
    expect(r.pageCount).toBe(3)
  })

  it('超页栏组前有内容 → 先整组让到新页，首片吃满一页', () => {
    const r = paginateBlocksV2(
      [v2('p', 0, 50), v2('div', 60, 510, { band: { height: 450 } })],
      H
    )
    expect(r.seams).toEqual([
      { y: 55, crossed: false, split: undefined },
      { y: 260, crossed: false, split: { block: 1, kind: 'band', keep: 200 } },
      { y: 460, crossed: false, split: { block: 1, kind: 'band', keep: 400 } }
    ])
    expect(r.pageCount).toBe(4)
  })

  it('末带余量进入后续块账目（续带从页顶 0 起）', () => {
    const band = paginateBlocksV2([v2('div', 0, 450, { band: { height: 450 } })], H)
    const withTail = paginateBlocksV2(
      [v2('div', 0, 450, { band: { height: 450 } }), v2('p', 460, 510)],
      H
    )
    expect(withTail.seams).toEqual(band.seams)
    expect(withTail.pageCount).toBe(band.pageCount)
  })
})

// —— 打印侧同策略契约（硬验收的另一半）。v2 翻转（M4.3b）：块级 avoid 撤除，
//    段落/表格交 Chromium 原生碎片化（屏测 paginateBlocksV2 同语义）；标题
//    avoid 保留（屏测标题回避前瞻同款）。 ——
describe('print chain keeps blocks together (view-model §5 hard acceptance)', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  // 重 import 链（@/util/pdf → @muyajs/core 构建产物），vitest 下数秒级。
  it('printable branch drops the block-level avoid (v2 line-level flip)', async() => {
    const { getCssForOptions } = await import('@/util/pdf')
    const css = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15
    })
    expect(css).not.toContain('.markdown-body>*{break-inside:avoid;}')
    // 标题仍与后随内容同页（屏测标题回避前瞻同款）。
    expect(css).toContain('h1,h2,h3,h4,h5,h6{break-after:avoid;break-inside:avoid;}')
  }, 30_000)

  it('printable branch styles the pagebreak marker as a forced page break', async() => {
    const { getCssForOptions } = await import('@/util/pdf')
    const css = await getCssForOptions({
      type: 'pdf',
      pageMarginTop: 20,
      pageMarginRight: 15,
      pageMarginBottom: 20,
      pageMarginLeft: 15
    })
    expect(css).toContain(
      '.markdown-body .mt-pagebreak{height:0;margin:0;padding:0;border:0;break-after:page;}'
    )
  }, 30_000)

  it('styledHtml branch does not paginate', async() => {
    const { getCssForOptions } = await import('@/util/pdf')
    const css = await getCssForOptions({ type: 'styledHtml' })
    expect(css).not.toContain('break-inside')
    expect(css).not.toContain('mt-pagebreak')
  }, 30_000)
})

// —— `<!-- pagebreak -->` 强制分页（M3a）与 frontmatter 纸型（M3b）。 ——
describe('forced pagebreak seams (view-model §5 / M3)', () => {
  const pb = (tag = 'figure'): PaperBlockBox => ({ tag, top: 0, bottom: 0, isPagebreak: true })

  it('a pagebreak marker forces a seam even when everything fits', () => {
    // 标记块 100..120，后块 130..500：容量全放得下，缝仍然落标记之后。
    const marker = pb()
    marker.top = 100
    marker.bottom = 120
    const r = paginateBlocks([block('p', 0, 90), marker, block('p', 130, 500)], 1000)
    expect(r.seams).toEqual([{ y: 125, crossed: false }])
    expect(r.pageCount).toBe(2)
  })

  it('a pagebreak at document start or with no content on the page is inert', () => {
    // 文档起始的分页符：fragmentainer 为空，forced break 无操作（镜像
    // Chromium）——后块仍在第 1 页。
    const marker = pb()
    marker.top = 0
    marker.bottom = 20
    const r = paginateBlocks([marker, block('p', 30, 300)], 1000)
    expect(r.seams).toEqual([])
    expect(r.pageCount).toBe(1)

    // 连续分页符同理：标记之间无正文，不产空白页。
    const m2 = pb()
    m2.top = 30
    m2.bottom = 50
    const r2 = paginateBlocks([marker, m2, block('p', 60, 300)], 1000)
    expect(r2.seams).toEqual([])
    expect(r2.pageCount).toBe(1)
  })

  it('a pagebreak resets page capacity (next page accounting restarts)', () => {
    // 页 1 内容到 900；标记强制缝后，后块在页 2 从 0 计——10..360 放得下。
    const marker = pb()
    marker.top = 910
    marker.bottom = 930
    const r = paginateBlocks([block('p', 0, 900), marker, block('p', 940, 1290)], 1000)
    expect(r.seams).toEqual([{ y: 935, crossed: false }])
    expect(r.pageCount).toBe(2)
  })
})

describe('paper geometry from frontmatter (view-model §5 / M3)', () => {
  it('reports the declared paper size, null when silent or unknown', () => {
    expect(parseDeclaredPaperSize('')).toBeNull()
    expect(parseDeclaredPaperSize('---\ntitle: x\n---\nbody')).toBeNull()
    expect(parseDeclaredPaperSize('---\npaper: a3\n---\nbody')).toBeNull()
    expect(parseDeclaredPaperSize('---\npaper: letter\n---\nbody')).toBe('letter')
    expect(parseDeclaredPaperSize('---\npaper: "Letter"\n---\nbody')).toBe('letter')
    expect(parseDeclaredPaperSize('---\npaper: A4\n---\nbody')).toBe('a4')
  })

  it('defaults to A4 without/unknown paper declaration', () => {
    expect(parsePaperGeometry('')).toEqual({ pageWidthMm: 210, pageHeightMm: 297 })
    expect(parsePaperGeometry('---\ntitle: x\n---\nbody')).toEqual({
      pageWidthMm: 210,
      pageHeightMm: 297
    })
    expect(parsePaperGeometry('---\npaper: a3\n---\nbody')).toEqual({
      pageWidthMm: 210,
      pageHeightMm: 297
    })
  })

  it('parses paper: letter (case-insensitive) and keeps a4 explicit', () => {
    expect(parsePaperGeometry('---\npaper: letter\n---\nbody')).toEqual({
      pageWidthMm: 215.9,
      pageHeightMm: 279.4
    })
    expect(parsePaperGeometry('---\npaper: "Letter"\n---\nbody')).toEqual({
      pageWidthMm: 215.9,
      pageHeightMm: 279.4
    })
    expect(parsePaperGeometry('---\npaper: A4\n---\nbody')).toEqual({
      pageWidthMm: 210,
      pageHeightMm: 297
    })
  })

  it('insertPagebreakMarkers swaps standalone comment lines only', async() => {
    const { insertPagebreakMarkers } = await import('@/util/exportHtml')
    expect(insertPagebreakMarkers('A\n\n<!-- pagebreak -->\n\nB')).toBe(
      'A\n\n<div class="mt-pagebreak"></div>\n\nB'
    )
    // 缩进与大小写宽容；行内注释保持惰性。
    expect(insertPagebreakMarkers('A\n\n   <!-- PageBreak -->\n\nB')).toBe(
      'A\n\n<div class="mt-pagebreak"></div>\n\nB'
    )
    expect(insertPagebreakMarkers('text with <!-- pagebreak --> inside')).toBe(
      'text with <!-- pagebreak --> inside'
    )
    // 多处标记全部替换（/g——漏掉会变成"只有第一个分页符生效"）。
    expect(
      insertPagebreakMarkers('A\n\n<!-- pagebreak -->\n\nB\n\n<!-- pagebreak -->\n\nC').match(
        /mt-pagebreak/g
      )
    ).toHaveLength(2)
  }, 30_000)
})

describe('paper theme from frontmatter (format / paperTheme)', () => {
  it('无声明 → null：不套论文主题，保持原始样式', () => {
    expect(parsePaperTheme('')).toBeNull()
    expect(parsePaperTheme('---\ntitle: x\n---\nbody')).toBeNull()
    expect(parsePaperTheme('---\ntheme: lecture\n---\nbody')).toBeNull()
  })

  it('paperTheme 旧键仍认（存量文档）', () => {
    expect(parsePaperTheme('---\npaperTheme: thesis\n---\nbody')).toBe('thesis')
    expect(parsePaperTheme('---\npaperTheme: "Thesis"\n---\nbody')).toBe('thesis')
  })

  it('format 简写与 format.preset 与 paperTheme 等价（新文档只写 format）', () => {
    expect(parsePaperTheme('---\nformat: thesis\n---\nbody')).toBe('thesis')
    expect(parsePaperTheme('---\nformat: "Thesis"\n---\nbody')).toBe('thesis')
    expect(parsePaperTheme('---\nformat:\n  preset: thesis\n  body:\n    font-size: 12pt\n---\nbody')).toBe('thesis')
    expect(parsePaperTheme('---\nformat:\n  body:\n    font-size: 12pt\n---\nbody')).toBe('thesis')
  })

  it('format 优先于 paperTheme（固定优先级，不看出现顺序）', () => {
    expect(parsePaperTheme('---\nformat: thesis\npaperTheme: academic\n---\nbody')).toBe('thesis')
    expect(parsePaperTheme('---\npaperTheme: academic\nformat: thesis\n---\nbody')).toBe('thesis')
  })

  it('未知预设回退 thesis，与 parseFormatSpec 一致', () => {
    expect(parsePaperTheme('---\nformat: nonexistent\n---\nbody')).toBe('thesis')
  })
})
