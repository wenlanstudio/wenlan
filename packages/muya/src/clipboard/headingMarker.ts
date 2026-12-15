import type Content from '../block/base/content';

// An atx heading stores its marker (`### `) in the content leaf's text, but
// the renderer hides it (`.mu-hide.mu-remove`), so a user dragging from the
// first *visible* character produces a selection offset past the marker. Left
// as-is, copy drops the marker (paste degrades to a paragraph) and cut keeps
// it (an orphan `###` is stranded in place). See #wenlan-heading-cut.
const ATX_HEADING_MARKER = /^( {0,3}#{1,6}[ \t]+)/;

/**
 * Return the marker prefix length when `offset` points into an atx heading's
 * hidden `# ` marker (i.e. the selection starts at or before the first visible
 * character), otherwise 0. The caller uses it to fold the marker into the
 * selected/truncated text so it travels with the selection.
 */
export function atxMarkerPrefixLength(block: Content, offset: number): number {
    if (block.blockName !== 'atxheading.content' || offset <= 0)
        return 0;

    const match = ATX_HEADING_MARKER.exec(block.text);
    if (match == null)
        return 0;

    // `offset` within (0, marker.length] means the caret sits inside the
    // marker or right at its visible edge — treat the whole marker as selected.
    return offset <= match[1].length ? match[1].length : 0;
}
