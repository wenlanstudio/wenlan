/**
 * The configuration blocks Typora popularised — and the ones people paste into
 * documents after writing them there — are JavaScript fragments, not JSON:
 *
 * ```chart
 * // ==BlockCodeConfig==
 * // @height           300px
 * // @backgroundColor  transparent
 * // ==/BlockCodeConfig==
 *
 * config = { type: "bar", data: { ... } }
 * ```
 *
 * Handing that to `JSON.parse` verbatim is what made every one of those blocks
 * render as `< Invalid Diagram Code >`, while the line-oriented types beside
 * them (PlantUML, ABC) were fine. Read them here first: lift the display
 * options out of the header, drop the comments and the assignment, and accept
 * the single quotes and trailing commas people leave in a hand-edited config.
 */

/** Lower-cased `@`-options from the block config header. */
export type TBlockOptions = Readonly<Record<string, string>>;

export interface IBlockSkeleton {
    options: TBlockOptions;
    /** The code once the header and comment lines are gone. */
    body: string;
}

export interface IParsedBlock<T> {
    options: TBlockOptions;
    value: T;
}

const CONFIG_OPEN = '==BlockCodeConfig==';
const CONFIG_CLOSE = '==/BlockCodeConfig==';

/** A trailing `x = ` in front of the object literal: `option = { ... }`. */
const ASSIGNMENT = /^\s*(?:(?:const|let|var)\s+[\w$]+|[\w$]+(?:\.[\w$]+)*)\s*=(?!=)/;

function leadingComment(line: string): string | null {
    const trimmed = line.trim();

    return trimmed.startsWith('//') ? trimmed.slice(2).trim() : null;
}

/** How far past a quoted run `start` points at, escapes included. */
function skipString(src: string, start: number): number {
    const quote = src[start];
    let i = start + 1;
    while (i < src.length) {
        if (src[i] === '\\') {
            i += 2;
            continue;
        }
        if (src[i] === quote)
            return i + 1;
        i++;
    }
    return src.length;
}

/**
 * Rewrite a raw single-quoted JavaScript string literal — outer quotes
 * included — as the JSON double-quoted literal for the same value. JS allows
 * escapes JSON does not (`\'`, `\v`, `\xHH`, `\u{...}`, a backslash before
 * almost anything), so the run is decoded to its actual value and
 * `JSON.stringify` re-encodes it, quotes, backslashes and control characters
 * included. An escape that does not decode leaves the run untouched, which
 * fails at `JSON.parse` the way the copy-through used to, rather than
 * silently changing what the block says.
 */
/** The escapes JSON already knows, keyed by the letter JS writes after `\`. */
const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
    n: '\n',
    t: '\t',
    r: '\r',
    b: '\b',
    f: '\f',
    v: '\v',
    0: '\0',
};

function jsonFromSingleQuoted(run: string): string {
    let value = '';
    // The outer quotes are `run[0]` and `run[run.length - 1]`; walk inside them.
    let i = 1;
    while (i < run.length - 1) {
        const ch = run[i];

        if (ch !== '\\') {
            value += ch;
            i++;
            continue;
        }

        const next = run[i + 1];
        if (next === undefined)
            return run;

        if (next in SIMPLE_ESCAPES) {
            value += SIMPLE_ESCAPES[next];
            i += 2;
            continue;
        }

        switch (next) {
            case 'x': {
                const hex = run.slice(i + 2, i + 4);
                if (!/^[0-9a-f]{2}$/i.test(hex))
                    return run;
                value += String.fromCharCode(Number.parseInt(hex, 16));
                i += 4;
                break;
            }

            case 'u': {
                if (run[i + 2] === '{') {
                    const end = run.indexOf('}', i + 3);
                    const hex = end === -1 ? '' : run.slice(i + 3, end);
                    if (!/^[0-9a-f]+$/i.test(hex))
                        return run;
                    const codePoint = Number.parseInt(hex, 16);
                    if (codePoint > 0x10FFFF)
                        return run;
                    value += String.fromCodePoint(codePoint);
                    i = end + 1;
                }
                else {
                    const hex = run.slice(i + 2, i + 6);
                    if (!/^[0-9a-f]{4}$/i.test(hex))
                        return run;
                    value += String.fromCharCode(Number.parseInt(hex, 16));
                    i += 6;
                }
                break;
            }

            case '\n':
            case '\r':
                // A backslash before a real newline joins the lines it spans.
                i += next === '\r' && run[i + 2] === '\n' ? 3 : 2;
                break;

            default:
                // `\'`, `\"`, `\\` and every other identity escape keep the
                // escaped character itself.
                value += next;
                i += 2;
        }
    }

    return JSON.stringify(value);
}

/** A run of characters that can stand as an unquoted property name. */
const IDENTIFIER = /^[A-Z_$][\w$]*/i;

/** The nesting the walk is in, so `,` knows whether it separates keys or values. */
type TContainer = 'object' | 'array';

interface IScanState {
    stack: TContainer[];
    /** Index in the output of a comma awaiting its verdict: trailing, or not. */
    comma: number;
    expectKey: boolean;
}

/**
 * Track what a structural character did to the walk, and rewrite the output
 * where that needs it. Anything else is literal enough to copy through.
 */
function trackStructure(ch: string, state: IScanState, out: string[]): void {
    switch (ch) {
        case '{':
            state.stack.push('object');
            state.expectKey = true;
            state.comma = -1;
            break;

        case '[':
            state.stack.push('array');
            state.expectKey = false;
            state.comma = -1;
            break;

        case '}':
        case ']':
            // No element followed the comma, so it is trailing — JSON has no room for it.
            if (state.comma !== -1) {
                out.splice(state.comma, 1);
                state.comma = -1;
            }
            state.stack.pop();
            state.expectKey = false;
            break;

        case ':':
            state.expectKey = false;
            state.comma = -1;
            break;

        case ',':
            state.comma = out.length - 1;
            state.expectKey = state.stack[state.stack.length - 1] === 'object';
            break;

        default:
            if (!/\s/.test(ch))
                state.comma = -1;
    }
}

/**
 * Rewrite what is legal in a JavaScript object literal and illegal in JSON, so
 * a config copied out of a document parses: comments, trailing commas,
 * property names without quotes, and strings in single quotes.
 *
 * Walks the source instead of pattern-matching it, because a URL such as
 * `http://cdn.example/a.drawio` carries both a `//` and characters that look
 * like the end of a comment. What it does not accept is behaviour — no
 * computed values, no spread, no functions. Those stay unsupported rather than
 * being eval'd, since the CSP MarkText ships forbids eval anyway; such a block
 * reports a syntax error naming the offending line.
 *
 * 导出给 quizCard：题面 JSON 围栏的宽容口径必须与 chart/wavedrom 一致，且与
 * md2slides 发布门的 relaxJson（逐字同源移植）对齐——编辑器认得出的题，
 * 发布门也必须认得出。
 */
export function relaxJson(src: string): string {
    const out: string[] = [];
    const state: IScanState = { stack: [], comma: -1, expectKey: false };
    let i = 0;

    while (i < src.length) {
        const ch = src[i];

        if (ch === '"' || ch === '\'') {
            const end = skipString(src, i);
            out.push(ch === '"' ? src.slice(i, end) : jsonFromSingleQuoted(src.slice(i, end)));
            i = end;
            state.comma = -1;
            continue;
        }

        if (ch === '/' && src[i + 1] === '/') {
            while (i < src.length && src[i] !== '\n')
                i++;
            continue;
        }

        if (ch === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            i = end === -1 ? src.length : end + 2;
            continue;
        }

        const name = state.expectKey ? IDENTIFIER.exec(src.slice(i))?.[0] : undefined;
        if (name) {
            out.push(`"${name}"`);
            i += name.length;
            state.expectKey = false;
            state.comma = -1;
            continue;
        }

        out.push(ch);
        i++;
        trackStructure(ch, state, out);
    }

    return out.join('');
}

/**
 * Split a block into its display options and the code it actually holds.
 *
 * `//` only opens a comment at the start of a line: anything else would eat
 * the `//` of every URL in the config.
 */
export function parseDiagramBlock(code: string): IBlockSkeleton {
    const options: Record<string, string> = {};
    const lines: string[] = [];
    let inConfig = false;

    for (const rawLine of code.split('\n')) {
        const line = rawLine.replace(/\r$/, '');
        const comment = leadingComment(line);

        if (comment !== null) {
            if (comment === CONFIG_OPEN) {
                inConfig = true;
            }
            else if (comment === CONFIG_CLOSE) {
                inConfig = false;
            }
            else if (inConfig && comment.startsWith('@')) {
                const [key, ...rest] = comment.slice(1).trim().split(/\s+/);
                if (key)
                    options[key.toLowerCase()] = rest.join(' ').trim();
            }
            continue;
        }

        // A header whose closing marker went missing ends at the first line
        // that is real code, so the block does not lose its whole body to it.
        if (inConfig)
            inConfig = false;

        lines.push(line);
    }

    return { options, body: lines.join('\n').trim() };
}

/** Drop a leading `x = ` so what is left is the value itself. */
export function stripAssignment(src: string): string {
    return src.replace(ASSIGNMENT, '').trim();
}

/**
 * Read a chart block: its options, and the object literal it evaluates to.
 *
 * @throws SyntaxError when there is no object there to read — the caller turns
 * that into the `< Invalid Diagram Code >` notice naming the diagram type.
 */
export function parseJsonBlock<T = Record<string, unknown>>(code: string): IParsedBlock<T> {
    const { options, body } = parseDiagramBlock(code);
    const value = JSON.parse(relaxJson(stripAssignment(body))) as T;

    return { options, value };
}

/**
 * Read out a `@width`/`@height` of the form `300px`, for a renderer that needs
 * a number rather than a CSS length. Returns null for anything else, including
 * the `auto` the blocks default to.
 */
export function pixelSize(value: string | undefined): number | null {
    const match = /^([\d.]+)px$/.exec(value ?? '');

    return match ? Number.parseFloat(match[1]) : null;
}

const JUSTIFY: Readonly<Record<string, string>> = {
    left: 'flex-start',
    center: 'center',
    right: 'flex-end',
};

/**
 * Put the block config header's display options on the preview container,
 * which is the whole reason people write them.
 */
export function applyBlockStyle(target: HTMLElement, options: TBlockOptions): void {
    for (const key of ['width', 'height']) {
        const value = options[key];
        if (value && value !== 'auto')
            target.style.setProperty(key, value);
    }

    const backgroundColor = options.backgroundcolor;
    if (backgroundColor && backgroundColor !== 'transparent' && backgroundColor !== 'auto')
        target.style.backgroundColor = backgroundColor;

    const justify = JUSTIFY[options.align ?? ''];
    if (justify) {
        target.style.display = 'flex';
        target.style.justifyContent = justify;
    }
}
