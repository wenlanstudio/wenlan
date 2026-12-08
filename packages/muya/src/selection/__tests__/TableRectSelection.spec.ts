// @vitest-environment happy-dom

import type Table from '../../block/gfm/table';
import type TableBodyCell from '../../block/gfm/table/cell';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';

// Coverage for the restored cross-cell table selection (Phase G). Dragging a
// rectangle of table cells highlights them and makes copy/cut operate on just
// that sub-range (legacy `tableSelectCellsCtrl`). These tests drive the
// `TableRectSelection` controller through real DOM mouse events and the
// `Clipboard` through a synthetic `copy`/`cut` event so the whole path —
// selection -> highlight -> clipboard payload / in-place clear — is exercised.

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

const TABLE_MD = [
    '| a1 | b1 | c1 |',
    '| --- | --- | --- |',
    '| a2 | b2 | c2 |',
    '| a3 | b3 | c3 |',
    '',
].join('\n');

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function firstTable(muya: Muya): Table {
    return muya.editor.scrollPage!.firstContentInDescendant()!.closestBlock('table') as Table;
}

function cellDom(table: Table, row: number, column: number): HTMLElement {
    const cell = table.cellAt(row, column) as TableBodyCell;
    // Fire the event from the editable content node so `closest('td...')`
    // resolves to the cell exactly like a real pointer would.
    return (cell.firstChild as { domNode: HTMLElement }).domNode;
}

function fireMouse(node: HTMLElement, type: string): void {
    const event = new MouseEvent(type, { bubbles: true, button: 0 });
    // happy-dom's MouseEvent omits the `x`/`y` accessors that `isMouseEvent`
    // (`'x' in event`) keys off; define them so the controller treats the
    // synthetic event like a real pointer event (real browsers and the e2e
    // expose `x` natively).
    if (!('x' in event))
        Object.defineProperty(event, 'x', { value: 0, configurable: true });

    node.dispatchEvent(event);
}

// Drag-select the rectangle whose corners are (r1,c1) and (r2,c2).
function dragSelect(table: Table, r1: number, c1: number, r2: number, c2: number): void {
    fireMouse(cellDom(table, r1, c1), 'mousedown');
    fireMouse(cellDom(table, r2, c2), 'mousemove');
    fireMouse(cellDom(table, r2, c2), 'mouseup');
}

function selectedCount(table: Table): number {
    return table.domNode!.querySelectorAll('.mu-table-cell-selected').length;
}

// Synthesise a clipboard event whose `setData` we can inspect.
function dispatchCopy(muya: Muya, type: 'copy' | 'cut') {
    const store = new Map<string, string>();
    const clipboardData = {
        setData: (fmt: string, value: string) => store.set(fmt, value),
        getData: (fmt: string) => store.get(fmt) ?? '',
    };
    const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
        clipboardData: typeof clipboardData;
    };
    event.clipboardData = clipboardData;
    muya.domNode.dispatchEvent(event);
    return store;
}

describe('cross-cell table selection — highlight', () => {
    it('highlights the dragged rectangle of cells', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        dragSelect(table, 0, 0, 1, 1); // 2x2 rectangle => 4 cells
        expect(selectedCount(table)).toBe(4);
        expect(muya.editor.selection.table.hasSelection).toBe(true);
    });

    it('keeps the table selection exclusive of any text selection', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        dragSelect(table, 0, 0, 1, 1);
        // The rectangle is the only selection: no model-level text caret and
        // no native range survive alongside it.
        expect(muya.editor.selection.table.hasSelection).toBe(true);
        expect(muya.editor.activeContentBlock).toBe(null);
        expect(document.getSelection()?.rangeCount).toBe(0);
    });

    it('does not start a selection when the pointer stays in one cell', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        fireMouse(cellDom(table, 0, 0), 'mousedown');
        fireMouse(cellDom(table, 0, 0), 'mouseup');
        expect(selectedCount(table)).toBe(0);
        expect(muya.editor.selection.table.hasSelection).toBe(false);
    });

    it('clears the previous selection on a new mousedown', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        dragSelect(table, 0, 0, 1, 1);
        expect(selectedCount(table)).toBe(4);
        fireMouse(cellDom(table, 2, 2), 'mousedown');
        expect(selectedCount(table)).toBe(0);
    });

    it('cancels the selection when the pointer is released outside the table', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        // Start a drag inside the table, then move/release outside it.
        fireMouse(cellDom(table, 0, 0), 'mousedown');
        fireMouse(cellDom(table, 0, 1), 'mousemove'); // selection arms + highlights
        expect(selectedCount(table)).toBeGreaterThan(0);
        fireMouse(muya.domNode, 'mousemove'); // pointer leaves the table
        fireMouse(muya.domNode, 'mouseup'); // released outside
        // Nothing frozen, no leftover highlight, no 1x1 anchor selection.
        expect(selectedCount(table)).toBe(0);
        expect(muya.editor.selection.table.hasSelection).toBe(false);
    });
});

describe('cross-cell table selection — copy', () => {
    it('copies a multi-cell rectangle as GFM table markdown', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        dragSelect(table, 0, 0, 1, 1);

        const store = dispatchCopy(muya, 'copy');
        const text = store.get('text/plain')!;
        // a1/b1 header row + a2/b2 body row, serialised as a table.
        expect(text).toContain('a1');
        expect(text).toContain('b1');
        expect(text).toContain('a2');
        expect(text).toContain('b2');
        expect(text).not.toContain('c1'); // the un-selected column is excluded
        expect(text).not.toContain('a3'); // the un-selected row is excluded
        // It is a real GFM table (header separator present).
        expect(text).toMatch(/\|\s*-+/);
    });

    it('copies a single selected cell as plain text (no table, no html)', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        // A genuine 1x1 selection: start the drag on a2, move onto a neighbour
        // (so selecting begins), then shrink the focus back to the anchor cell.
        fireMouse(cellDom(table, 1, 0), 'mousedown');
        fireMouse(cellDom(table, 1, 1), 'mousemove'); // starts selecting
        fireMouse(cellDom(table, 1, 0), 'mousemove'); // shrink back to anchor
        fireMouse(cellDom(table, 1, 0), 'mouseup');

        const store = dispatchCopy(muya, 'copy');
        expect(store.get('text/plain')).toBe('a2');
        expect(store.get('text/html')).toBe('');
    });
});

describe('cross-cell table selection — cut', () => {
    it('empties only the selected cells, leaving the rest intact', async () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        dragSelect(table, 0, 0, 1, 1);

        dispatchCopy(muya, 'cut');

        await vi.waitFor(() => {
            const md = muya.getMarkdown();
            // The selected cells (a1/b1/a2/b2) are cleared; the others survive.
            expect(md).not.toMatch(/\ba1\b/);
            expect(md).not.toMatch(/\bb2\b/);
            expect(md).toContain('c1');
            expect(md).toContain('a3');
        });
        expect(muya.editor.selection.table.hasSelection).toBe(false);
    });
});

describe('cross-cell table selection — selection-change, markdown & rect', () => {
    it('emits selection-change with kind "table" and table affiliation on drag, selectTable, selectSingleCell and clear', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);
        const events: Array<Record<string, unknown>> = [];
        muya.on('selection-change', (payload: unknown) => {
            events.push(payload as Record<string, unknown>);
        });

        // A plain press inside one cell must not report a table selection.
        fireMouse(cellDom(table, 0, 0), 'mousedown');
        expect(muya.editor.selection.table.hasSelection).toBe(false);
        fireMouse(cellDom(table, 0, 0), 'mouseup');
        expect(events.filter(e => e.kind === 'table')).toHaveLength(0);

        // Cross-cell drag emits one table selection-change on mouseup.
        dragSelect(table, 0, 0, 1, 1);
        const tableEvents = events.filter(e => e.kind === 'table');
        expect(tableEvents).toHaveLength(1);
        expect(tableEvents[0].hasSelection).toBe(true);
        const aff = tableEvents[0].affiliation as Array<{ type: string; blockName: string }>;
        expect(aff.some(a => a.type === 'figure' && a.blockName === 'table')).toBe(true);

        // Clearing an active selection emits hasSelection: false once; clearing again is silent.
        muya.editor.selection.table.clear();
        muya.editor.selection.table.clear();
        const afterClear = events.filter(e => e.kind === 'table');
        expect(afterClear).toHaveLength(2);
        expect(afterClear[1].hasSelection).toBe(false);

        // Programmatic selectSingleCell and selectTable emit once each.
        muya.editor.selection.table.selectSingleCell(table.cellAt(0, 0) as TableBodyCell);
        muya.editor.selection.table.selectTable(table);
        const afterProgrammatic = events.filter(e => e.kind === 'table');
        expect(afterProgrammatic).toHaveLength(4);
        expect(afterProgrammatic[2].hasSelection).toBe(true);
        expect(afterProgrammatic[3].hasSelection).toBe(true);
    });

    it('returns GFM markdown from getSelectedMarkdown() for multi-cell and whole-table selections, and plain text for a single frozen cell', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);

        dragSelect(table, 0, 0, 1, 1);
        const subMd = muya.getSelectedMarkdown();
        expect(subMd).toContain('a1');
        expect(subMd).toContain('b2');
        expect(subMd).not.toContain('c1');
        expect(subMd).toMatch(/\|\s*-+/);

        muya.editor.selection.table.selectSingleCell(table.cellAt(1, 0) as TableBodyCell);
        expect(muya.getSelectedMarkdown()).toBe('a2');

        muya.editor.selection.table.selectTable(table);
        const fullMd = muya.getSelectedMarkdown();
        expect(fullMd).toContain('a1');
        expect(fullMd).toContain('c3');
        expect(fullMd).toMatch(/\|\s*-+/);
    });

    it('preserves GFM table markdown in getSelectedMarkdown() for cross-block selections spanning a table', () => {
        const md = `Intro\n\n${TABLE_MD}\nOutro\n`;
        const muya = bootMuya(md);
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        muya.editor.selection.setSelection(
            { block: first, path: first.path, offset: 0 },
            { block: last, path: last.path, offset: last.text.length },
        );

        const selected = muya.getSelectedMarkdown();
        expect(selected).toContain('Intro');
        expect(selected).toMatch(/\|\s*a1\s*\|\s*b1\s*\|\s*c1\s*\|/);
        expect(selected).toContain('Outro');
    });

    it('computes the union bounding rect across all selected cells in getSelectionRect()', () => {
        const muya = bootMuya(TABLE_MD);
        const table = firstTable(muya);

        // Stub layout geometry on cells in the 2x2 sub-rectangle.
        const mockRect = (left: number, top: number, width: number, height: number): DOMRect =>
            ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

        vi.spyOn(table.cellAt(0, 0)!.domNode!, 'getBoundingClientRect').mockReturnValue(mockRect(100, 200, 80, 30));
        vi.spyOn(table.cellAt(0, 1)!.domNode!, 'getBoundingClientRect').mockReturnValue(mockRect(180, 200, 90, 30));
        vi.spyOn(table.cellAt(1, 0)!.domNode!, 'getBoundingClientRect').mockReturnValue(mockRect(100, 230, 80, 40));
        vi.spyOn(table.cellAt(1, 1)!.domNode!, 'getBoundingClientRect').mockReturnValue(mockRect(180, 230, 90, 40));

        dragSelect(table, 0, 0, 1, 1);

        expect(muya.getSelectionRect()).toEqual({
            left: 100,
            top: 200,
            right: 270,
            bottom: 270,
            width: 170,
            height: 70,
        });

        muya.editor.selection.table.clear();
        expect(muya.getSelectionRect()).toBeNull();
    });

    it('supports both cross-cell drag selection and single-cell native text selection in readOnly mode (table lens)', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const muya = new Muya(host, {
            markdown: TABLE_MD,
            readOnly: true,
        } as ConstructorParameters<typeof Muya>[1]);
        muya.init();
        bootedHosts.push(muya.domNode);

        const table = firstTable(muya);
        const events: Array<Record<string, unknown>> = [];
        muya.on('selection-change', (payload: unknown) => {
            events.push(payload as Record<string, unknown>);
        });

        // Cross-cell drag works in readOnly mode and emits table selection-change.
        dragSelect(table, 0, 0, 1, 1);
        expect(muya.editor.selection.table.hasSelection).toBe(true);
        expect(events.some(e => e.kind === 'table' && e.hasSelection === true)).toBe(true);
        expect(muya.getSelectedMarkdown()).toMatch(/\|\s*-+/);

        // Clearing restores empty markdown; a native range inside one cell is still readable.
        muya.editor.selection.table.clear();
        expect(muya.getSelectedMarkdown()).toBe('');

        const cellContentDom = cellDom(table, 0, 0);
        const walker = document.createTreeWalker(cellContentDom, NodeFilter.SHOW_TEXT);
        const textNode = walker.nextNode()!;
        const range = document.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, textNode.textContent!.length);
        const sel = document.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);

        expect(muya.getSelectedMarkdown()).toBe('a1');
    });
});
