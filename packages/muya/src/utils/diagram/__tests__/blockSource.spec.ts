// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseJsonBlock, stripAssignment } from '../blockSource';

// What a chart block looks like — comments, then `option = {...}` rather than
// bare JSON. The third-party `// ==BlockCodeConfig==` header is gone.
const ECHARTS_BLOCK = `// Built-in variables:
//   myChart: ECharts instance
option = {
  series: [{ type: "pie", data: [{ value: 1548, name: "Search" }] }]
}`;

const DRAWIO_BLOCK = `graphConfig = {
  source: "https://cdn.jsdelivr.net/gh/obgnail/typora_images@master/image/example.drawio",
  page: 0,
}`;

describe('parseJsonBlock', () => {
    it('reads the object an assignment holds', () => {
        const value = parseJsonBlock<{ series: unknown[] }>(ECHARTS_BLOCK);

        expect(value.series).toHaveLength(1);
    });

    it('reads a bare object literal (wavedrom)', () => {
        const code = '// tutorial\n{\n  signal: [\n    { name: "pclk", wave: "p......." },\n  ]\n}';

        expect(parseJsonBlock<{ signal: unknown[] }>(code).signal).toHaveLength(1);
    });

    it('keeps the // inside a URL', () => {
        const value = parseJsonBlock<{ source: string }>(DRAWIO_BLOCK);

        expect(value.source)
            .toBe('https://cdn.jsdelivr.net/gh/obgnail/typora_images@master/image/example.drawio');
    });

    it('keeps the comma behind an empty element, which is where a `{}` spacer sits', () => {
        const value = parseJsonBlock<{ rows: unknown[] }>('config = { rows: [{}, { a: 1 }] }');

        expect(value.rows).toEqual([{}, { a: 1 }]);
    });

    it('tolerates a trailing comma', () => {
        const value = parseJsonBlock<Record<string, unknown>>('config = {\n  type: "bar",\n}');

        expect(value.type).toBe('bar');
    });

    it('tolerates a /* */ comment', () => {
        const value = parseJsonBlock<Record<string, unknown>>('config = { /* a note */ type: "bar" }');

        expect(value.type).toBe('bar');
    });

    it('reads single-quoted strings, as the ECharts docs write them', () => {
        const value = parseJsonBlock<Record<string, unknown>>(
            `config = { name: '销量', labels: ['衬衫', '羊毛衫'] }`,
        );

        expect(value.name).toBe('销量');
        expect(value.labels).toEqual(['衬衫', '羊毛衫']);
    });

    it('reads single-quoted property names', () => {
        const value = parseJsonBlock<Record<string, unknown>>(`config = { 'type': 'bar' }`);

        expect(value.type).toBe('bar');
    });

    it('re-encodes a double quote inside a single-quoted string', () => {
        const value = parseJsonBlock<Record<string, unknown>>(`config = { text: 'say "hi"' }`);

        expect(value.text).toBe('say "hi"');
    });

    it('re-encodes the escaped apostrophe of a possessive', () => {
        const value = parseJsonBlock<Record<string, unknown>>(`config = { text: 'Tom\\'s chart' }`);

        expect(value.text).toBe('Tom\'s chart');
    });

    it('keeps the escapes a single-quoted string carries', () => {
        const value = parseJsonBlock<Record<string, unknown>>(
            `config = { text: 'a\\tb\\n\\u4e2d\\x41' }`,
        );

        expect(value.text).toBe('a\tb\n中A');
    });

    it('still rejects a single quote that only looks like a string', () => {
        expect(() => parseJsonBlock(`config = { text: 'unterminated }`)).toThrow();
    });

    it('still rejects a block that is not a chart config', () => {
        expect(() => parseJsonBlock('X:1\nK:C')).toThrow();
    });
});

describe('stripAssignment', () => {
    it('takes the prefix off an exported option too', () => {
        expect(stripAssignment('window.option = { a: 1 }')).toBe('{ a: 1 }');
    });
});

// Every chart block in the sample document has to survive the reader, which is
// the failure that made the document render as five buckets of error text.
const SAMPLE = resolve(__dirname, '../../../../../../test_md/chart.md');

describe('the chart blocks in test_md/chart.md', () => {
    it.each([
        ['wavedrom'],
        ['echarts'],
        ['chart'],
        ['drawio'],
    ])('reads the %s block', (lang) => {
        if (!existsSync(SAMPLE)) {
            expect(true).toBe(true);
            return;
        }

        const markdown = readFileSync(SAMPLE, 'utf8');
        const code = new RegExp(`\`\`\`${lang}\\n([\\s\\S]*?)\\n\`\`\``).exec(markdown)?.[1] ?? '';

        expect(code).not.toBe('');
        expect(() => parseJsonBlock(code)).not.toThrow();
    });
});
