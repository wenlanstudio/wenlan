// Sizing normalization for author-supplied `<svg>` markup (raw HTML blocks and
// ` ```svg ` fences). Shared by the HTML-block preview and the desktop host's
// vector injection for svg fences.

// A raw `<svg>` without width/height defaults to 100% × 100% of its containing
// block (SVG1.1 attribute defaults) — a `viewBox="0 0 100 100"` icon would
// stretch over the whole editor body. Pin un-sized svg to its intrinsic size
// (viewBox dims, else the 300×150 replaced-element default) so the view-scoped
// CSS clamp (paper view: max-width + height: auto) only kicks in for genuinely
// oversized drawings. Attributes the author wrote are never overwritten;
// percentage values have no measurable basis and are left alone (same policy
// as desktop's svgFence / md2slides' svgHost).
function viewBoxDims(svg: Element): { width: number; height: number } | null {
    const dims = (svg.getAttribute('viewBox') ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
    if (dims.length !== 4 || !dims.every(Number.isFinite))
        return null;
    const width = dims[2]!;
    const height = dims[3]!;
    return width > 0 && height > 0 ? { width, height } : null;
}

export function normalizeSvgSize(svg: Element): void {
    const pxOf = (value: string | null): number | null => {
        const match = /^(\d+(?:\.\d+)?)(?:\s*px)?$/.exec(String(value ?? '').trim());
        const n = match ? Number(match[1]) : Number.NaN;
        return Number.isFinite(n) && n > 0 ? n : null;
    };
    const fmt = (n: number) => String(Math.round(n * 100) / 100);

    const hasWidth = svg.hasAttribute('width');
    const hasHeight = svg.hasAttribute('height');
    const width = pxOf(svg.getAttribute('width'));
    const height = pxOf(svg.getAttribute('height'));

    if (hasWidth && hasHeight) {
        // Fully sized. Back-fill a viewBox from px dims when missing, so
        // `max-width: 100%` scales the drawing down instead of clipping it
        // (same move as diagram render.ts sizeSvg).
        if (!svg.getAttribute('viewBox') && width !== null && height !== null)
            svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        return;
    }

    const dims = viewBoxDims(svg);
    if (dims === null) {
        // Nothing to derive a missing dim from. Only the fully un-sized case
        // gets the replaced-element default; partial/% specs keep svg's
        // native defaults (the paper-view CSS clamp guards the width side).
        if (!hasWidth && !hasHeight) {
            svg.setAttribute('width', '300');
            svg.setAttribute('height', '150');
        }
        return;
    }

    if (!hasWidth && !hasHeight) {
        svg.setAttribute('width', fmt(dims.width));
        svg.setAttribute('height', fmt(dims.height));
    }
    else if (!hasWidth) {
        if (height !== null)
            svg.setAttribute('width', fmt(height * (dims.width / dims.height)));
    }
    else {
        if (width !== null)
            svg.setAttribute('height', fmt(width * (dims.height / dims.width)));
    }
}
