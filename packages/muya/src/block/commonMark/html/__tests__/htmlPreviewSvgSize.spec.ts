// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { normalizeSvgSize } from '../htmlPreview';

// A raw `<svg>` HTML block without width/height defaults to 100% × 100% of the
// editor body (SVG1.1 attribute defaults): a `viewBox="0 0 100 100"` drawing
// stretched over the whole pane. normalizeSvgSize pins un-sized svg to its
// intrinsic size so the CSS clamp only kicks in for genuinely oversized
// drawings; author-written attributes are never overwritten.
function parse(html: string): SVGSVGElement {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc.querySelector('svg')!;
}

describe('normalizeSvgSize (html preview svg sizing)', () => {
    it('pins an un-sized svg to its viewBox dims', () => {
        const svg = parse('<svg viewBox="0 0 100 100"><line x1="0" y1="0" x2="100" y2="100"/></svg>');
        normalizeSvgSize(svg);
        expect(svg.getAttribute('width')).toBe('100');
        expect(svg.getAttribute('height')).toBe('100');
    });

    it('falls back to the replaced-element default when nothing is measurable', () => {
        const svg = parse('<svg><rect width="20" height="20"/></svg>');
        normalizeSvgSize(svg);
        expect(svg.getAttribute('width')).toBe('300');
        expect(svg.getAttribute('height')).toBe('150');
    });

    it('never overwrites author-written px width/height, but back-fills a missing viewBox', () => {
        const svg = parse('<svg width="240" height="120"><rect width="240" height="120"/></svg>');
        normalizeSvgSize(svg);
        expect(svg.getAttribute('width')).toBe('240');
        expect(svg.getAttribute('height')).toBe('120');
        expect(svg.getAttribute('viewBox')).toBe('0 0 240 120');

        const sized = parse('<svg width="240" height="120" viewBox="0 0 9 9"></svg>');
        normalizeSvgSize(sized);
        expect(sized.getAttribute('viewBox')).toBe('0 0 9 9');
    });

    it('derives one missing dim from the viewBox ratio, keeps % dims untouched', () => {
        const svg = parse('<svg viewBox="0 0 200 100" height="50"></svg>');
        normalizeSvgSize(svg);
        expect(svg.getAttribute('width')).toBe('100');

        const pct = parse('<svg viewBox="0 0 200 100" width="100%"></svg>');
        normalizeSvgSize(pct);
        expect(pct.getAttribute('width')).toBe('100%');
        expect(pct.hasAttribute('height')).toBe(false);
    });

    it('leaves a fully un-sized svg with % dims alone (full-bleed intent)', () => {
        const svg = parse('<svg width="100%" height="100%"></svg>');
        normalizeSvgSize(svg);
        expect(svg.getAttribute('width')).toBe('100%');
        expect(svg.getAttribute('height')).toBe('100%');
    });
});
