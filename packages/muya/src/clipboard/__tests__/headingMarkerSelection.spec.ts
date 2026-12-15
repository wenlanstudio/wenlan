// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { Muya } from '../../muya';
import type { IAnchorFocusInfo } from '../../selection/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { SelectionCaretType, SelectionDirection } from '../../selection/types';

// A user drags from the FIRST VISIBLE character of an atx heading. The `# `
// marker is rendered hidden, so the DOM offset points just past the marker.
// Copy must keep the marker (paste still parses as a heading) and cut must
// remove it (no orphan `###` stranded in the document). Regression for the
// WenLan report where cutting a heading+body left a lone grey `###`.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function stub(
    muya: Muya,
    ab: Content,
    ao: number,
    fb: Content,
    fo: number,
    direction = SelectionDirection.FORWARD,
) {
    // Capture paths eagerly: a cut converts/removes blocks, and a re-entrant
    // getSelection during history/cursor work would read a detached parent.
    const anchorPath = ab.path;
    const focusPath = fb.path;
    muya.editor.selection.getSelection = () => ({
        anchor: { offset: ao, block: ab, path: anchorPath },
        focus: { offset: fo, block: fb, path: focusPath },
        isCollapsed: false,
        isSelectionInSameBlock: ab === fb,
        direction,
        type: SelectionCaretType.RANGE,
    });
}

async function cut(muya: Muya): Promise<void> {
    muya.editor.clipboard.cutHandler();
    await new Promise(r => setTimeout(r, 40));
}

// For cross-block cuts the stub must follow the caret that `setCursor` moves
// to the merged start block; otherwise the heading's `convertToParagraph`
// reads a still-cross-block stubbed selection and gets a null cursor.
function stubMutableSelection(
    muya: Muya,
    ab: Content,
    ao: number,
    fb: Content,
    fo: number,
) {
    let aBlock: Content = ab;
    let aOff = ao;
    let fBlock: Content = fb;
    let fOff = fo;
    let aPath = ab.path;
    let fPath = fb.path;
    const orig = muya.editor.selection.setSelection.bind(muya.editor.selection);
    muya.editor.selection.setSelection = (a: IAnchorFocusInfo, f: IAnchorFocusInfo) => {
        aBlock = a.block;
        aOff = a.offset;
        fBlock = f.block;
        fOff = f.offset;
        aPath = a.path ?? aPath;
        fPath = f.path ?? fPath;
        return orig(a, f);
    };
    muya.editor.selection.getSelection = () => ({
        anchor: { offset: aOff, block: aBlock, path: aPath },
        focus: { offset: fOff, block: fBlock, path: fPath },
        isCollapsed: aBlock === fBlock && aOff === fOff,
        isSelectionInSameBlock: aBlock === fBlock,
        direction: SelectionDirection.FORWARD,
        type: SelectionCaretType.RANGE,
    });
}

describe('atx heading marker rides with a drag from the first visible character', () => {
    it('copy keeps the `### ` marker when the start offset is past it', () => {
        const muya = bootMuya('### 6.2 HAVING\n\npara\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = sp.lastContentInDescendant()!;
        // '### ' is 4 chars; the user drags from '6' (visible start).
        stub(muya, heading, 4, para, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('### 6.2 HAVING\n\npa\n');
    });

    it('same-block copy from the visible start keeps the marker', () => {
        const muya = bootMuya('### 6.2 HAVING\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        stub(muya, heading, 4, heading, heading.text.length);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('### 6.2 HAVING');
    });

    it('copy still drops the marker when the start is well past it', () => {
        const muya = bootMuya('### 6.2 HAVING\n\npara\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = sp.lastContentInDescendant()!;
        // from 'AVING' (offset 9) — clearly inside visible text.
        stub(muya, heading, 9, para, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('AVING\n\npa\n');
    });

    it('cross-block cut removes the `### ` marker, leaving no orphan', async () => {
        const muya = bootMuya('### 6.2 HAVING\n\npara tail\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = heading.nextContentInContext()!;
        // Select from the heading's visible start through 'para ', leaving
        // 'tail' as the surviving fragment that joins the start block.
        stubMutableSelection(muya, heading, 4, para, 5);
        await cut(muya);

        const md = muya.getMarkdown();
        expect(md).not.toContain('###');
        expect(md.trim()).toBe('tail');
    });

    it('same-block cut from the visible start takes the marker with it', async () => {
        const muya = bootMuya('### 6.2 HAVING\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        stub(muya, heading, 4, heading, heading.text.length);
        await cut(muya);

        // Heading content fully consumed incl. marker; no stray `###`.
        expect(muya.getMarkdown()).not.toContain('###');
    });
});
