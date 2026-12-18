// Maps a sidebar TOC entry (its slug) onto the matching heading element in the
// live editor DOM, so the caller can scroll it into view.
//
// `@muyajs/core` slugs are stable per-block ids that are NOT stamped onto the
// heading DOM, so a `#slug` selector never matches. `getTOC` enumerates headings
// in document order, but the live DOM can also contain headings that `getTOC`
// does not return (for example a title inserted by a renderer), or the TOC can
// contain a heading that is not a direct DOM child. Index-only pairing then
// shifts entries in either direction: a TOC-only heading makes 4.2 land on 4.3,
// while a DOM-only heading makes it land on 4.1.
//
// Resolve by normalized heading text first, using the TOC occurrence to keep
// duplicate headings distinct, and fall back to document order when text is not
// available. The DOM query stays scoped to direct `.mu-container` children,
// matching the blocks `getTOC` walks and excluding blockquote/list headings.
export const TOP_LEVEL_HEADINGS_SELECTOR =
  '.mu-container > h1, .mu-container > h2, .mu-container > h3, .mu-container > h4, .mu-container > h5, .mu-container > h6'

/** Clearance in CSS pixels between a revealed heading and the editor viewport. */
export const TOC_HEADING_TOP_GAP = 24

interface TocHeadingLike {
  slug?: unknown
  content?: unknown
  lvl?: unknown
}

const normalizeHeadingText = (text: string): string =>
  text.replace(/^\s*#{1,6}\s+/, '').replace(/\s+/g, ' ').trim()

const headingText = (heading: Element): string =>
  normalizeHeadingText(heading.textContent ?? '')

export const resolveTocHeadingElement = (
  container: Element,
  listToc: ReadonlyArray<TocHeadingLike>,
  slug: unknown
): Element | null => {
  const index = listToc.findIndex((item) => item.slug === slug)
  if (index < 0) return null

  const headings = Array.from(container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR))
  const target = listToc[index]!
  const targetText = typeof target.content === 'string' ? normalizeHeadingText(target.content) : ''
  const targetLevel = typeof target.lvl === 'number' ? target.lvl : null

  if (targetText) {
    const matches = headings.filter((heading) => {
      if (headingText(heading) !== targetText) return false
      return targetLevel == null || heading.tagName === `H${targetLevel}`
    })
    if (matches.length > 0) {
      const priorOccurrences = listToc.slice(0, index).filter((item) => {
        const text = typeof item.content === 'string' ? normalizeHeadingText(item.content) : ''
        return text === targetText && (targetLevel == null || item.lvl === targetLevel)
      }).length
      return matches[priorOccurrences] ?? matches[0]!
    }
  }

  return headings[index] ?? null
}

/**
 * Returns the scroll position that places a TOC heading below the editor's
 * visible top edge. The editor can move down when window chrome such as the tab
 * bar is shown, so the alignment is relative to the scroll container rather
 * than a fixed window coordinate.
 */
export const getTocHeadingScrollTop = (container: HTMLElement, heading: Element): number => {
  const containerTop = container.getBoundingClientRect().top
  const headingTop = heading.getBoundingClientRect().top
  return container.scrollTop + headingTop - containerTop - TOC_HEADING_TOP_GAP
}
