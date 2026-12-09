// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';
import { cutSelection } from '../clipboard/cut';

// Repro + regression guard: select-all + Delete collapses the document to one
// empty paragraph (clipboard/cut.ts resetToEmptyParagraph), then Undo must
// restore the headings so the desktop outline (muya.getTOC) is not left empty.
//
// The outline bug itself was an EVENT-TIME desync: `Editor.updateContents`
// used to emit `json-change` right after applying the op to the json state but
// BEFORE the pick/drop walk rebuilt the live block tree. The desktop derives
// its TOC from the live tree inside that handler, so it snapshotted the
// pre-undo (empty) headings and the store's equal-guard never refreshed. The
// listener assertions below pin the contract: when `json-change` fires, the
// live tree (getTOC) must already agree with the json state (getMarkdown).

const bootedMuyas: Muya[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedMuyas.length)
        bootedMuyas.pop()!.destroy();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

const MD = '# Alpha\n\nhello\n\n## Beta\n\nworld\n';

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedMuyas.push(muya);
    return muya;
}

function topLevelNames(muya: Muya): string[] {
    const names: string[] = [];
    muya.editor.scrollPage!.forEach((child) => {
        names.push((child as { blockName: string }).blockName);
    });
    return names;
}

describe('select-all delete then undo restores headings for the outline', () => {
    it('undo restores document, live tree, and TOC', () => {
        const muya = bootMuya(MD);
        const sp = muya.editor.scrollPage!;
        const { selection } = muya.editor;
        const first = sp.firstContentInDescendant() as Content;
        const last = sp.lastContentInDescendant() as Content;

        // Whole-document selection (anchor first leaf, focus last leaf).
        selection.setSelection(
            { offset: 0, block: first, path: first.path },
            { offset: last.text.length, block: last, path: last.path },
        );
        expect(selection.getSelection()?.isSelectionInSameBlock).toBe(false);

        // Snapshots taken INSIDE the json-change handler — the moment the
        // desktop derives markdown and TOC from the engine. Armed before the
        // delete so both events of the round-trip are captured.
        const eventSnapshots: { md: string; toc: string[] }[] = [];
        const listener = () => {
            eventSnapshots.push({
                md: muya.getMarkdown(),
                toc: muya.getTOC().map(t => t.content),
            });
        };
        muya.on('json-change', listener);

        // Ctrl+A + Delete → cutSelection → resetToEmptyParagraph.
        cutSelection(muya.editor.clipboard);
        muya.editor.jsonState.flush();

        expect(muya.getMarkdown().trim()).toBe('');
        expect(topLevelNames(muya)).toEqual(['paragraph']);

        // Dump the recorded undo op for diagnosis on failure.
        const stack = (muya.editor.history as unknown as {
            _stack: { undo: { operation: unknown; rebuild?: boolean }[] };
        })._stack;
        expect(stack.undo.length).toBe(1);

        muya.undo();
        muya.off('json-change', listener);

        // Event-time coherence: the delete event reports the emptied document,
        // the undo event must report the RESTORED document — tree included.
        expect(eventSnapshots).toHaveLength(2);
        expect(eventSnapshots[0]!.md.trim()).toBe('');
        expect(eventSnapshots[0]!.toc).toEqual([]);
        expect(eventSnapshots[1]!.md).toBe(MD);
        expect(eventSnapshots[1]!.toc).toEqual(['Alpha', 'Beta']);

        // Post-undo state across all three views of the document.
        expect(muya.getMarkdown()).toBe(MD);
        expect(topLevelNames(muya)).toEqual(['atx-heading', 'paragraph', 'atx-heading', 'paragraph']);
        expect(muya.getTOC().map(t => t.content)).toEqual(['Alpha', 'Beta']);
    });
});
