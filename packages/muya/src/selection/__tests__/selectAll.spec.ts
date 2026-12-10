// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Table from '../../block/gfm/table';
import type Selection from '../index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';

// #48: one ctrl+a selects the whole document, everywhere. No block/cell/table
// escalation: table highlight is cleared first, then the text selection spans
// the document.

const bootedMuyas: Muya[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    vi.restoreAllMocks();
    while (bootedMuyas.length)
        bootedMuyas.pop()!.destroy();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedMuyas.push(muya);
    return muya;
}

const TABLE_MD = '| a | b |\n| --- | --- |\n| c | d |\n';

function getTable(muya: Muya): Table {
    const first = muya.editor.scrollPage!.firstContentInDescendant()!;
    return first.closestBlock('table') as Table;
}

function cellContent(table: Table, row: number, column: number): Content {
    return table.cellAt(row, column)!.firstChild as unknown as Content;
}

function expectWholeDocument(muya: Muya, selection: Selection): void {
    const sp = muya.editor.scrollPage!;
    expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
    expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
}

describe('selection.selectAll selects the whole document in one press', () => {
    it('does not stop at a table cell', () => {
        const muya = bootMuya(`${TABLE_MD}\nbelow\n`);
        const table = getTable(muya);
        const { selection } = muya.editor;

        cellContent(table, 0, 0).setCursor(0, 0, false);
        selection.selectAll();

        expect(selection.table.hasSelection).toBe(false);
        expectWholeDocument(muya, selection);
    });

    it('clears a frozen whole-table selection', () => {
        const muya = bootMuya(`${TABLE_MD}\nbelow\n`);
        const table = getTable(muya);
        const { selection } = muya.editor;

        selection.table.selectTable(table);
        expect(selection.table.isWholeTableSelected()).toBe(true);

        selection.selectAll();

        expect(selection.table.hasSelection).toBe(false);
        expectWholeDocument(muya, selection);
    });

    it('selects the whole document from a caret inside a code block', () => {
        const muya = bootMuya('```js\nconst a = 1\nconst b = 2\n```\n');
        const { selection } = muya.editor;
        const codeLeaf = muya.editor.scrollPage!.lastContentInDescendant()!;

        codeLeaf.setCursor(0, 3, false);
        selection.selectAll();

        expectWholeDocument(muya, selection);
    });

    it('selects the whole document from a language-input block', () => {
        const muya = bootMuya('```js\nconst a = 1\n```\n\nbelow\n');
        const langInput = muya.editor.scrollPage!.firstContentInDescendant()!;
        const { selection } = muya.editor;
        expect(langInput.blockName).toBe('language-input');

        langInput.setCursor(0, 0, false);
        selection.selectAll();

        expectWholeDocument(muya, selection);
    });

    it('selects the whole document from a plain paragraph caret', () => {
        const muya = bootMuya('hello world\n\nsecond line\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const { selection } = muya.editor;

        first.setCursor(0, 0, false);
        selection.selectAll();

        expectWholeDocument(muya, selection);
    });

    it('selects the whole document from a multi-block selection', () => {
        const muya = bootMuya('hello world\n\nsecond line\n');
        const sp = muya.editor.scrollPage!;
        const first = sp.firstContentInDescendant()!;
        const second = sp.lastContentInDescendant()!;
        const { selection } = muya.editor;

        selection.setSelection(
            { offset: 0, block: first, path: first.path },
            { offset: second.text.length, block: second, path: second.path },
        );
        selection.selectAll();

        expectWholeDocument(muya, selection);
    });
});
