// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finalizeRenderedDiagram, renderDiagram, waitForRenderedDiagram, withMermaidInit } from '../render';
import { clearDiagramMarkupCache } from '../renderCache';

// The WASM compiler is the fallback engine: stub it so the exe-first and
// fallback paths can be asserted without instantiating WebAssembly. The call
// counter pins the markup cache: an engine rebuild re-renders every block, and
// a repeated render of identical source must be served from the cache, not
// from a second compiler run.
const vizCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('@viz-js/viz', () => ({
    instance: async () => ({
        renderSVGElement: (code: string) => {
            vizCalls.count += 1;
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('data-code', code);
            return svg;
        },
    }),
}));

const hosts: HTMLElement[] = [];

afterEach(() => {
    while (hosts.length) hosts.pop()!.remove();
});

function makeTarget(html = ''): HTMLElement {
    const target = document.createElement('div');
    target.innerHTML = html;
    document.body.appendChild(target);
    hosts.push(target);
    return target;
}

const FALLBACK = 'Diagram';

describe('finalizeRenderedDiagram — viewBox', () => {
    it('derives a viewBox from the pixel width/height of an svg that has none', () => {
        const target = makeTarget('<svg width="640" height="480"></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 640 480');
    });

    it('leaves an existing viewBox untouched', () => {
        const target = makeTarget('<svg viewBox="0 0 10 20" width="640" height="480"></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 10 20');
    });

    it('applies once an svg that mounts before its dimensions gets sized', async () => {
        const target = makeTarget();

        finalizeRenderedDiagram(target, FALLBACK);

        target.innerHTML = '<svg></svg>';
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(target.querySelector('svg')!.getAttribute('viewBox')).toBeNull();
        expect(target.getAttribute('role')).toBeNull();

        const svg = target.querySelector('svg')!;
        svg.setAttribute('width', '300');
        svg.setAttribute('height', '150');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(svg.getAttribute('viewBox')).toBe('0 0 300 150');
        expect(target.getAttribute('role')).toBe('img');
    });
});

describe('finalizeRenderedDiagram — giving up on a render', () => {
    it('stops describing a diagram once the caller cancels', async () => {
        const target = makeTarget();

        const cancel = finalizeRenderedDiagram(target, FALLBACK);
        cancel();

        // What arrives now belongs to whatever replaced that render.
        target.innerHTML = '<svg width="300" height="150"></svg>';
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(target.getAttribute('role')).toBeNull();
        expect(target.getAttribute('aria-label')).toBeNull();
    });

    it('is safe to cancel a render that already finished', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"></svg>');

        const cancel = finalizeRenderedDiagram(target, FALLBACK);
        cancel();

        expect(target.getAttribute('role')).toBe('img');
    });
});

describe('finalizeRenderedDiagram — accessible name', () => {
    it('marks the target as an image', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('role')).toBe('img');
    });

    it('names the diagram from its <title>', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"><title>Order flow</title></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Order flow');
    });

    it('names the diagram from its <desc>', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"><desc>Three services talking</desc></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Three services talking');
    });

    it('joins a title and a description', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1"><title>Order flow</title><desc>Three services talking</desc></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Order flow. Three services talking');
    });

    it('prefers an aria-label the renderer already put on the svg', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1" aria-label="Explicit"><title>Order flow</title></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Explicit');
    });

    it('ignores the boilerplate <desc> Raphael stamps on flowchart.js output', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1"><desc>Created with Raphaël 2.1.0</desc></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });

    it('falls back when the svg carries no accessible text', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"><g></g></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });

    it('names a server-rendered PlantUML image', () => {
        const target = makeTarget('<img src="https://www.plantuml.com/plantuml/svg/abc">');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('role')).toBe('img');
        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });

    it('ignores a nested title that belongs to a shape rather than the diagram', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1"><g><title>Node A</title></g></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });
});

describe('waitForRenderedDiagram — asynchronous drawSVG', () => {
    it('resolves immediately when a sized svg is already there', async () => {
        const target = makeTarget('<svg width="640" height="480"></svg>');

        await expect(waitForRenderedDiagram(target)).resolves.toBe(true);
    });

    it('waits for an svg that lands after the render resolved', async () => {
        const target = makeTarget();
        const waiting = waitForRenderedDiagram(target);

        setTimeout(() => {
            target.innerHTML = '<svg width="762" height="369"></svg>';
        }, 10);

        await expect(waiting).resolves.toBe(true);
        expect(target.querySelector('svg')).not.toBeNull();
    });

    it('waits for the dimensions when the svg mounts before them', async () => {
        const target = makeTarget();
        const waiting = waitForRenderedDiagram(target);
        target.innerHTML = '<svg></svg>';
        const svg = target.querySelector('svg')!;

        setTimeout(() => {
            svg.setAttribute('width', '762');
            svg.setAttribute('height', '369');
        }, 10);

        await expect(waiting).resolves.toBe(true);
        expect(svg.getAttribute('width')).toBe('762');
    });

    it('times out instead of hanging when the diagram never lands', async () => {
        vi.useFakeTimers();
        try {
            const target = makeTarget();
            const waiting = waitForRenderedDiagram(target);

            await vi.advanceTimersByTimeAsync(5000);

            await expect(waiting).resolves.toBe(false);
        }
        finally {
            vi.useRealTimers();
        }
    });
});

describe('renderDiagram — types with no bundled renderer', () => {
    // Both of these are drawn outside the browser sandbox, so they must not go
    // through the lazy renderer loader: it has no library to give them and
    // used to reject with "Unknown diagram name" before their branch ran.
    const draw = (
        type: string,
        code: string,
        renderExternalDiagram?: (...args: never[]) => Promise<void>,
    ): Promise<void> => renderDiagram({
        type,
        code,
        target: makeTarget(),
        vegaTheme: 'latimes',
        mermaidTheme: 'default',
        plantumlServer: '',
        sequenceTheme: 'simple',
        drawioServer: 'https://embed.diagrams.net',
        renderExternalDiagram,
    } as never);

    it('asks for a Python instead of reporting an unknown renderer', async () => {
        await expect(draw('matplotlib', 'plt.plot([1, 2])')).rejects.toThrow(/Python/);
    });

    it('hands a matplotlib block to the host renderer', async () => {
        const target = makeTarget();
        await renderDiagram({
            type: 'matplotlib',
            code: 'plt.plot([1, 2])',
            target,
            vegaTheme: '',
            mermaidTheme: '',
            plantumlServer: '',
            sequenceTheme: 'simple',
            drawioServer: '',
            renderExternalDiagram: async (_type, _code, host) => {
                host.innerHTML = '<img src="data:image/svg+xml;base64,AA">';
            },
        });

        expect(target.querySelector('img')).not.toBeNull();
    });

    it('reports a DrawIO source that cannot be fetched', async () => {
        const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
        vi.stubGlobal('fetch', fetchMock);

        await expect(draw('drawio', 'graphConfig = { source: "https://example.invalid/a.drawio" }'))
            .rejects
            .toThrow(/source at .* could not be loaded/);
        expect(fetchMock).toHaveBeenCalled();

        vi.unstubAllGlobals();
    });
});

describe('renderDiagram — Graphviz exe first, WASM as backup', () => {
    const graphvizOptions = (target: HTMLElement, renderExternalDiagram?: (...args: never[]) => Promise<void>) => ({
        type: 'graphviz',
        code: 'digraph G { A -> B }',
        target,
        vegaTheme: '',
        mermaidTheme: 'default',
        plantumlServer: '',
        sequenceTheme: 'simple',
        drawioServer: '',
        renderExternalDiagram,
    });

    it('uses the host dot renderer and never loads the WASM module on success', async () => {
        const target = makeTarget();
        const external = vi.fn(async (_type: string, _code: string, host: HTMLElement) => {
            host.innerHTML = '<img data-graphviz-engine="exe" src="data:image/png;base64,AA">';
        });

        await renderDiagram(graphvizOptions(target, external) as never);

        expect(external).toHaveBeenCalledWith('graphviz', 'digraph G { A -> B }', target);
        expect(target.querySelector('img[data-graphviz-engine="exe"]')).not.toBeNull();
        expect(target.querySelector('svg')).toBeNull();
    });

    it('falls back to WASM with a hover-only notice when dot.exe fails', async () => {
        const target = makeTarget();

        await renderDiagram(graphvizOptions(target, async () => {
            throw new Error('no dot');
        }) as never);

        const svg = target.querySelector('svg');
        expect(svg).not.toBeNull();
        expect(svg!.getAttribute('data-graphviz-engine')).toBe('wasm-fallback');
        expect(svg!.querySelector('title')?.textContent).toMatch(/WASM/);
    });

    it('still renders graphviz with WASM when no host renderer is injected', async () => {
        const target = makeTarget();

        await renderDiagram(graphvizOptions(target) as never);

        expect(target.querySelector('svg')).not.toBeNull();
        expect(target.querySelector('svg')!.getAttribute('data-graphviz-engine')).toBeNull();
    });
});

describe('renderDiagram — PlantUML local first, public server as backup', () => {
    const plantumlOptions = (
        target: HTMLElement,
        renderExternalDiagram?: (...args: never[]) => Promise<void>,
    ) => ({
        type: 'plantuml',
        code: '@startuml\nA -> B\n@enduml',
        target,
        vegaTheme: '',
        mermaidTheme: 'default',
        plantumlServer: 'https://www.plantuml.com/plantuml',
        sequenceTheme: 'simple',
        drawioServer: '',
        renderExternalDiagram,
    });

    it('uses the host renderer and never asks the server on success', async () => {
        const target = makeTarget();
        const external = vi.fn(async (_type: string, _code: string, host: HTMLElement) => {
            host.innerHTML = '<img data-plantuml-engine="local" src="data:image/svg+xml;base64,AA">';
        });

        await renderDiagram(plantumlOptions(target, external) as never);

        expect(external).toHaveBeenCalledWith('plantuml', '@startuml\nA -> B\n@enduml', target);
        expect(target.querySelector('img[data-plantuml-engine="local"]')).not.toBeNull();
        expect(target.querySelector('img[data-plantuml-engine="remote"]')).toBeNull();
    });

    it('falls back to the server image, marked, when the host cannot draw', async () => {
        const target = makeTarget();

        await renderDiagram(plantumlOptions(target, async () => {
            throw new Error('no jar');
        }) as never);

        const img = target.querySelector('img')!;
        expect(img.getAttribute('src')).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/svg\//);
        expect(img.getAttribute('data-plantuml-engine')).toBe('remote');
        expect(img.getAttribute('title')).toMatch(/public PlantUML server/);
    });

    it('draws through the server without a marker when no host renderer is injected', async () => {
        const target = makeTarget();

        await renderDiagram(plantumlOptions(target) as never);

        const img = target.querySelector('img')!;
        expect(img.getAttribute('src')).toMatch(/plantuml\.com\/plantuml\/svg\//);
        expect(img.getAttribute('data-plantuml-engine')).toBeNull();
    });
});

describe('renderDiagram — markup cache (view-switch re-renders hit cache)', () => {
    const wasmOptions = (target: HTMLElement, code = 'digraph G { A -> B }') => ({
        type: 'graphviz',
        code,
        target,
        vegaTheme: '',
        mermaidTheme: 'default',
        plantumlServer: '',
        sequenceTheme: 'simple',
        drawioServer: '',
    });

    beforeEach(() => {
        clearDiagramMarkupCache();
        vizCalls.count = 0;
    });

    it('replays a cached WASM drawing instead of re-running the compiler', async () => {
        const first = makeTarget();
        await renderDiagram(wasmOptions(first) as never);
        expect(vizCalls.count).toBe(1);

        // Simulated engine rebuild: a fresh target with the same source.
        const second = makeTarget();
        await renderDiagram(wasmOptions(second) as never);

        expect(vizCalls.count).toBe(1);
        const svg = second.querySelector('svg');
        expect(svg).not.toBeNull();
        expect(svg!.getAttribute('data-code')).toBe('digraph G { A -> B }');
    });

    it('re-renders when the source differs', async () => {
        await renderDiagram(wasmOptions(makeTarget()) as never);
        await renderDiagram(wasmOptions(makeTarget(), 'digraph H { B -> C }') as never);

        expect(vizCalls.count).toBe(2);
    });

    it('treats the wasm-fallback marker as part of the key', async () => {
        // No-host render (plain 'wasm' key)...
        await renderDiagram(wasmOptions(makeTarget()) as never);
        // ...then the same code where the host dot renderer failed ('wasm-fallback' key).
        const fallbackTarget = makeTarget();
        await renderDiagram({
            ...wasmOptions(fallbackTarget),
            renderExternalDiagram: async () => {
                throw new Error('no dot');
            },
        } as never);

        expect(vizCalls.count).toBe(2);
        expect(fallbackTarget.querySelector('svg')!.getAttribute('data-graphviz-engine')).toBe('wasm-fallback');
    });
});

describe('withMermaidInit', () => {
    it('puts the directive in front of plain diagram code', () => {
        expect(withMermaidInit('graph TD\n  A-->B', { htmlLabels: false }))
            .toBe('%%{init: {"htmlLabels":false}}%%\ngraph TD\n  A-->B');
    });

    it('puts the directive after a YAML frontmatter block', () => {
        const code = '---\nconfig:\n  theme: forest\n---\ngraph TD\n  A-->B';

        expect(withMermaidInit(code, { htmlLabels: false })).toBe(
            '---\nconfig:\n  theme: forest\n---\n%%{init: {"htmlLabels":false}}%%\ngraph TD\n  A-->B',
        );
    });

    it('survives CRLF frontmatter', () => {
        const code = '---\r\nconfig:\r\n---\r\ngraph TD';

        expect(withMermaidInit(code, { htmlLabels: false }))
            .toBe('---\r\nconfig:\r\n---\r\n%%{init: {"htmlLabels":false}}%%\ngraph TD');
    });

    it('is idempotent', () => {
        const once = withMermaidInit('graph TD', { htmlLabels: false });

        expect(withMermaidInit(once, { htmlLabels: false })).toBe(once);
    });

    it('leaves a `---` that is not frontmatter alone', () => {
        expect(withMermaidInit('graph TD\n---\n', { htmlLabels: false }))
            .toBe('%%{init: {"htmlLabels":false}}%%\ngraph TD\n---\n');
    });
});
