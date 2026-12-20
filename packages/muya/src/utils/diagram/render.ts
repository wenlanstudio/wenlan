import type { TDiagramType } from '../../state/types';
import type { TExternalDiagramRenderer } from '../../types';
import { applyBlockStyle, parseDiagramBlock, parseJsonBlock, pixelSize } from './blockSource';
import { loadDrawioDiagram, renderDrawio } from './drawio';
import loadRenderer from './index';
import { isQuizCardType, renderQuizCard } from './quizCard';
import type { IQuizInteractionOptions } from './quizCard';
import { isCodeAnswerType, renderCodeAnswerCard } from './codeCard';
import {
    diagramMarkupKey,
    getCachedDiagramMarkup,
    putCachedDiagramMarkup,
} from './renderCache';

// Mermaid's own `run()` derives the id it stamps on the rendered `<svg>` from
// `Date.now()`, and its renderers then resolve that id with a document-wide
// lookup. Two diagrams whose renders begin in the same millisecond therefore
// draw into a single element: the first block shows both diagrams on top of
// each other, the second stays empty (#5023). Mint the id here instead —
// `render()` takes one — so concurrent renders can never share it.
let mermaidRenderCount = 0;

// Live Chart.js instances by preview container, so a re-render disposes the
// one before it instead of stacking instances on the editor's element.
const chartRegistry = new WeakMap<HTMLElement, { destroy: () => void }>();

const RAPHAEL_DESC = /^Created with Rapha/;

// Stage sizes for the renderers that need to be told how big to draw: ECharts
// measures its container (zero-wide in an offscreen export host), while
// Chart.js only draws into a canvas of its own.
const ECHARTS_HEIGHT = '300px';
const CHART_WIDTH = 640;
const CHART_HEIGHT = 400;

/** The subset of a Chart.js config these blocks set: everything that comes in is handed over. */
interface IChartConfig {
    options?: Record<string, unknown>;
}

// Each renderer arrives from a lazy `import()` whose shape is its own library's,
// so the helper that drives it declares what it needs from it.
type TLoadedRenderer = Awaited<ReturnType<typeof loadRenderer>>;

/**
 * ECharts takes its size from the container, and a preview awaiting its first
 * render measures zero — without a height the chart draws zero pixels tall and
 * the block looks like nothing happened.
 *
 * Live drawing goes to a canvas: that is where the tooltip, the legend and
 * every hover highlight live, and it survives a chart with thousands of points
 * where the svg renderer spends its time building nodes. Anything that leaves
 * the app — an exported image, a saved HTML file — has no canvas to copy, so
 * it asks for the svg renderer instead.
 */
function renderECharts(
    render: TLoadedRenderer,
    target: HTMLElement,
    code: string,
    dark: boolean,
    vector: boolean,
): void {
    const { options, value } = parseJsonBlock(code);
    applyBlockStyle(target, options);
    if (!options.height && !target.style.height)
        target.style.height = ECHARTS_HEIGHT;

    // Rendering replaces `target`'s contents, but echarts keeps a registry
    // entry keyed on the element until disposed — re-initialising without
    // this logs a warning and leaves the old instance unreachable.
    render.dispose(target);

    // Export re-renders into an offscreen host (`position:fixed;left:-99999px`)
    // whose width is shrink-to-fit. With no `@width` on the block the container
    // measures 0, and the svg renderer draws a 0-width chart — rasterising that
    // gives a 1px blank PNG. Tell ECharts the stage size explicitly for vector
    // output; a live preview keeps its canvas and the editor's column width.
    const initOpts: { renderer: 'svg' | 'canvas'; width?: number; height?: number } = {
        renderer: vector ? 'svg' : 'canvas',
    };
    if (vector) {
        initOpts.width = target.clientWidth || pixelSize(options.width) || CHART_WIDTH;
        initOpts.height = target.clientHeight || pixelSize(options.height) || CHART_HEIGHT;
    }
    const chart = render.init(target, dark ? 'dark' : undefined, initOpts);

    // The svg is serialised immediately after `setOption`. With animation on,
    // that is frame zero: axes, grid and legend are there, but the series have
    // not been drawn yet — the exported chart looks empty even at the right size.
    chart.setOption(vector ? { ...value, animation: false } : value);
    if (!vector)
        centreCanvasStage(target);
}

/**
 * Centre the canvas ECharts drew.
 *
 * Zrender wraps the canvas in a `<div>` of its own, sized in pixels and
 * carrying `margin: 0`. An `<svg>` is an inline box, so the container's
 * `text-align: center` used to place it; a block-level stage ignores that and
 * sits against the left edge as soon as it is narrower than the column — which
 * is what a block that asks for a width, or one measured before the editor laid
 * it out, produces. Auto margins centre it either way, and do nothing once the
 * stage is already as wide as its container.
 */
function centreCanvasStage(target: HTMLElement): void {
    const stage = target.querySelector('canvas')?.parentElement;
    if (!(stage instanceof HTMLElement))
        return;

    stage.style.marginLeft = 'auto';
    stage.style.marginRight = 'auto';
}

function renderChartJs(render: TLoadedRenderer, target: HTMLElement, code: string): void {
    const { options, value } = parseJsonBlock<IChartConfig>(code);
    applyBlockStyle(target, options);
    target.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = pixelSize(options.width) ?? CHART_WIDTH;
    canvas.height = pixelSize(options.height) ?? CHART_HEIGHT;
    target.appendChild(canvas);

    // Export re-renders into an offscreen host, so the chart must draw at
    // its own declared size instead of tracking the container.
    const Chart = render;
    const config = { ...value, options: { animation: false, responsive: false, ...value.options } };
    // Chart.js keeps its own canvas registry; destroying the previous
    // instance stops a re-render from doubling listeners.
    const previous = chartRegistry.get(target);
    previous?.destroy();
    const chart = new Chart(canvas, config);
    chartRegistry.set(target, chart);
}

// Give a fixed-size `<svg>` (one with `width`/`height` px attributes but no
// `viewBox`) a viewBox derived from those dimensions, so `max-width: 100%`
// scales it down to fit instead of clipping it. Returns false while the
// dimensions are still missing.
function sizeSvg(svg: Element): boolean {
    if (svg.getAttribute('viewBox'))
        return true;
    const width = Number.parseFloat(svg.getAttribute('width') ?? '');
    const height = Number.parseFloat(svg.getAttribute('height') ?? '');
    if (width > 0 && height > 0) {
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        return true;
    }
    return false;
}

function accessibleName(media: Element, fallback: string): string {
    if (media.tagName.toLowerCase() !== 'svg')
        return fallback;

    const explicit = media.getAttribute('aria-label');
    if (explicit)
        return explicit;

    let title = '';
    let desc = '';
    for (const child of Array.from(media.children)) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'title' && !title)
            title = (child.textContent ?? '').trim();
        else if (tag === 'desc' && !desc)
            desc = (child.textContent ?? '').trim();
    }
    // flowchart.js draws through Raphael, which stamps its own <desc> on every diagram.
    if (RAPHAEL_DESC.test(desc))
        desc = '';

    return [title, desc].filter(Boolean).join('. ') || fallback;
}

function applyFinalizations(target: HTMLElement, fallback: string): boolean {
    // A canvas counts: ECharts and Chart.js draw into one, and there is no
    // `<svg>` for a screen reader to find there.
    const media = target.querySelector('svg, img, canvas');
    if (!media)
        return false;
    if (media.tagName.toLowerCase() === 'svg' && !sizeSvg(media))
        return false;

    target.setAttribute('role', 'img');
    target.setAttribute('aria-label', accessibleName(media, fallback));

    return true;
}

// `drawSVG` (js-sequence-diagrams / flowchart.js) renders the `<svg>`
// asynchronously — it's drawn from a theme callback after its font loads — so
// neither the element nor its `width`/`height` attributes are there
// synchronously. Try once, then observe `target` until the diagram lands.
export function finalizeRenderedDiagram(target: HTMLElement, fallbackLabel: string): () => void {
    if (applyFinalizations(target, fallbackLabel))
        return () => {};

    const observer = new MutationObserver(() => {
        if (applyFinalizations(target, fallbackLabel))
            observer.disconnect();
    });
    observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['width', 'height'],
    });
    // Safety net so the observer can't leak if the diagram never renders.
    const timer = setTimeout(() => observer.disconnect(), 5000);

    // The caller owns this render: it must be able to give up on one that is
    // still waiting, rather than let it describe what replaced it.
    return () => {
        clearTimeout(timer);
        observer.disconnect();
    };
}

// An export serialises `target` as soon as `renderDiagram` resolves, but
// `drawSVG` (js-sequence-diagrams / flowchart.js) paints its `<svg>` from a
// theme callback after the font loads — on a cold cache nothing is there yet
// and the fence falls back to exporting as code. `finalizeRenderedDiagram`
// solves the same race for the live preview with a MutationObserver; this is
// its Promise counterpart for callers that need the drawing immediately.
const DIAGRAM_READY_TIMEOUT = 5000;

function hasReadySvg(target: HTMLElement): boolean {
    const svg = target.querySelector('svg');
    if (!svg)
        return false;
    if (svg.getAttribute('viewBox'))
        return true;
    return Number.parseFloat(svg.getAttribute('width') ?? '') > 0
        && Number.parseFloat(svg.getAttribute('height') ?? '') > 0;
}

/** Resolves true once a `drawSVG` diagram has landed, false on timeout. */
export function waitForRenderedDiagram(target: HTMLElement): Promise<boolean> {
    if (hasReadySvg(target))
        return Promise.resolve(true);

    return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const observer = new MutationObserver(() => {
            if (!hasReadySvg(target))
                return;
            observer.disconnect();
            clearTimeout(timer);
            resolve(true);
        });
        observer.observe(target, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['width', 'height', 'viewBox'],
        });
        timer = setTimeout(() => {
            observer.disconnect();
            resolve(false);
        }, DIAGRAM_READY_TIMEOUT);
        // The svg may land in the gap between the first check and observe().
        if (hasReadySvg(target)) {
            observer.disconnect();
            clearTimeout(timer);
            resolve(true);
        }
    });
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n/;

/**
 * Prefix `code` with a mermaid `%%{init}%%` directive so the config applies to
 * this one render. Mermaid's `initialize()` is process-global, and the live
 * preview re-initializes before every render, so mutating it around an export
 * would race whatever else is rendering.
 */
export function withMermaidInit(code: string, config: Record<string, unknown>): string {
    const directive = `%%{init: ${JSON.stringify(config)}}%%`;
    const frontmatter = FRONTMATTER.exec(code)?.[0] ?? '';
    const body = code.slice(frontmatter.length);

    return body.startsWith(directive)
        ? code
        : `${frontmatter}${directive}\n${body}`;
}

export interface IRenderOptions {
    // `string` rather than TDiagramType: hosts pass the type through from
    // their own loosely typed diagram sources.
    type: string;
    code: string;
    target: HTMLElement;
    vegaTheme: string;
    mermaidTheme: string;
    plantumlServer: string;
    sequenceTheme: 'hand' | 'simple';
    /** Base URL of the diagrams.net embed the `drawio` type renders against. */
    drawioServer: string;
    /**
     * Host-provided renderer for diagram types that need a facility outside
     * the browser sandbox (matplotlib runs a local Python). Optional: muya
     * standalone has no such facility and reports that instead.
     */
    renderExternalDiagram?: TExternalDiagramRenderer;
    /**
     * Draw as vector rather than to a canvas, for output that leaves the
     * preview: an exported image, or an HTML file that has to carry the
     * drawing as markup. Only ECharts draws both ways today.
     */
    vector?: boolean;
    /**
     * i18n lookup for diagram types that render labels of their own (the quiz
     * card badges and its reveal button). Optional: callers without a locale
     * fall back to the English key text.
     */
    translate?: (key: string) => string;
    /**
     * 题卡考试交互态（ASSESSMENT-DELIVERY §五）：host 注入回调与草稿恢复态。
     * 仅 diagramPreview（编辑器预览）透传；导出/markdownToHtml 不传 → 永不交互。
     */
    quizInteraction?: IQuizInteractionOptions;
}

export interface IExportRenderOptions extends IRenderOptions {
    /**
     * Mermaid draws node labels into a `<foreignObject>` by default, and
     * Chromium refuses to paint one when the svg is loaded as an `<img>` —
     * rasterising such a diagram loses every label. Pass false to get a
     * `<text>`-only svg.
     */
    htmlLabels: boolean;
}

export async function renderDiagramForExport({
    htmlLabels,
    ...options
}: IExportRenderOptions): Promise<void> {
    const code = options.type === 'mermaid' && !htmlLabels
        ? withMermaidInit(options.code, { htmlLabels: false })
        : options.code;

    await renderDiagram({ ...options, code, vector: true });

    // flowchart.js / js-sequence-diagrams draw asynchronously (they wait for
    // their font before painting the svg), and an export serialises `target`
    // the moment this promise settles. Without this wait a cold font cache
    // leaves no svg to read and the fence is exported as code instead.
    if (options.type === 'flowchart' || options.type === 'sequence')
        await waitForRenderedDiagram(options.target);
}

export async function renderDiagram({
    type,
    code,
    target,
    vegaTheme,
    mermaidTheme,
    plantumlServer,
    sequenceTheme,
    drawioServer,
    renderExternalDiagram,
    vector,
    translate,
    quizInteraction,
}: IRenderOptions) {
    // Wenlan prefers the installed Graphviz binary over the bundled WASM
    // compiler. The host callback is optional (muya standalone has no IPC),
    // and a failure is not fatal: fall through to the WASM renderer below.
    // Keeping this ahead of `loadRenderer` also means the WASM module is not
    // imported at all on machines where dot.exe does the drawing.
    let graphvizFallback = false;
    if (type === 'graphviz' && renderExternalDiagram) {
        try {
            await renderExternalDiagram(type, code, target);
            return;
        }
        catch {
            graphvizFallback = true;
        }
    }

    // Same shape for PlantUML: the host runs the local jar (`java -jar …`),
    // which draws offline and keeps the diagram source on the machine. A host
    // without one — or one whose jar/Java is unusable — falls through to the
    // public render server below, and the block says so.
    let plantumlFallback = false;
    if (type === 'plantuml' && renderExternalDiagram) {
        try {
            await renderExternalDiagram(type, code, target);
            return;
        }
        catch {
            plantumlFallback = true;
        }
    }

    // An `svg` fence carries the complete drawing as markup. The host
    // validates + normalizes it (same rules as the deck's svgHost) and
    // injects a vector `<svg>` — 2026-11-29 拍板：视图里一切矢量，栅格化只在
    // 导出边界。Ahead of `loadRenderer` so the type is fully handled by the
    // host before any renderer is looked up.
    if (type === 'svg') {
        if (!renderExternalDiagram) {
            throw new Error(
                'SVG diagrams need a host renderer (canvas rasterisation).',
            );
        }
        await renderExternalDiagram(type, code, target);
        return;
    }

    // 题面 JSON 围栏（C′）：纯 DOM 题卡，没有库可加载，赶在 loadRenderer
    // 之前接住。结构坏掉时 throw，由调用方转为 `< Invalid Diagram Code >` 错误卡。
    if (isQuizCardType(type)) {
        renderQuizCard(target, code, type, translate, quizInteraction);
        return;
    }

    // 片段作答块（code 卡，ASSESSMENT-DELIVERY §2.3）：同一交互注入，无注入时
    // 是只读脚手架展示（教师版/导出）。
    if (isCodeAnswerType(type)) {
        renderCodeAnswerCard(target, code, translate, quizInteraction);
        return;
    }

    const render = await loadRenderer(type as TDiagramType);
    const options = {};
    if (type === 'vega-lite') {
        Object.assign(options, {
            actions: false,
            tooltip: false,
            renderer: 'svg',
            theme: vegaTheme,
            ast: true,
        });
    }
    else if (type === 'sequence') {
        Object.assign(options, { theme: sequenceTheme });
    }

    if (type === 'plantuml') {
        const diagram = render.parse(code, plantumlServer);
        target.innerHTML = '';
        diagram.insertImgElement(target);
        if (plantumlFallback) {
            // Light-touch notice: a tooltip on hover, never an error card — the
            // server drew it, and that is worth knowing (it needs the network
            // and sends the diagram source to a third party).
            const img = target.querySelector('img');
            if (img) {
                img.setAttribute('data-plantuml-engine', 'remote');
                img.setAttribute(
                    'title',
                    'Rendered by the public PlantUML server — set up a local PlantUML in Preferences → Image',
                );
            }
        }
    }
    else if (type === 'vega-lite') {
        // Same cache rationale as mermaid (svg renderer, tooltip/actions off —
        // replayed markup is inert). The theme is part of the key.
        const cacheKey = diagramMarkupKey([type, vegaTheme, code]);
        const cached = getCachedDiagramMarkup(cacheKey);
        if (cached !== null) {
            target.innerHTML = cached;
            return;
        }
        await render(target, JSON.parse(code), options);
        putCachedDiagramMarkup(cacheKey, target.innerHTML);
    }
    else if (type === 'flowchart' || type === 'sequence') {
        const diagram = render.parse(code);
        target.innerHTML = '';
        diagram.drawSVG(target, options);
    }
    else if (type === 'mermaid') {
        // Cache by (theme, code): engine rebuilds recreate every block and each
        // fresh DiagramPreview re-renders, so view flips re-ran parse+render
        // for every mermaid block on the page. On a hit the rendered svg is
        // replayed as markup; `bindFunctions` from the original render is not
        // re-bound (interactive elements in cached diagrams stay inert, which
        // static lecture diagrams don't miss).
        const cacheKey = diagramMarkupKey([type, mermaidTheme, code]);
        const cached = getCachedDiagramMarkup(cacheKey);
        if (cached !== null) {
            target.innerHTML = cached;
            return;
        }
        render.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: mermaidTheme,
        });
        await render.parse(code);
        const { svg, bindFunctions } = await render.render(
            `mu-mermaid-${++mermaidRenderCount}`,
            code,
            target,
        );
        target.innerHTML = svg;
        bindFunctions?.(target);
        putCachedDiagramMarkup(cacheKey, svg);
    }
    else if (type === 'graphviz') {
        // Same cache rationale as mermaid; the fallback notice flag is part of
        // the key so an exe→wasm machine change re-renders rather than
        // replaying a drawing stamped with the wrong engine marker.
        const cacheKey = diagramMarkupKey([type, graphvizFallback ? 'wasm-fallback' : 'wasm', code]);
        const cached = getCachedDiagramMarkup(cacheKey);
        if (cached !== null) {
            const tpl = document.createElement('template');
            tpl.innerHTML = cached;
            const svg = tpl.content.firstElementChild;
            if (svg) {
                target.innerHTML = '';
                target.appendChild(svg);
                return;
            }
        }
        // The module exports `instance()`, which resolves to a compiler bound
        // to its WASM module; repeated calls reuse the same instance.
        const { instance } = render;
        const viz = await instance();
        target.innerHTML = '';
        const svg = viz.renderSVGElement(code);
        if (graphvizFallback) {
            // Light-touch notice: a tooltip on hover, never an error card. The
            // WASM compiler has no fonts or plugins from the installed
            // Graphviz, so the drawing can differ from what dot.exe produces.
            svg.setAttribute('data-graphviz-engine', 'wasm-fallback');
            const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
            title.textContent
                = 'Rendered with the built-in WASM engine — dot.exe was unavailable, so fonts, plugins and layout may differ from the installed Graphviz';
            svg.insertBefore(title, svg.firstChild);
        }
        target.appendChild(svg);
        putCachedDiagramMarkup(cacheKey, svg.outerHTML);
    }
    else if (type === 'wavedrom') {
        const { options, value } = parseJsonBlock(code);
        applyBlockStyle(target, options);
        // Cache the ONML markup (block styling above stays outside the cache).
        const cacheKey = diagramMarkupKey([type, code]);
        const cached = getCachedDiagramMarkup(cacheKey);
        if (cached !== null) {
            target.innerHTML = cached;
            return;
        }
        target.innerHTML = '';
        // `renderAny` returns the drawing as ONML; stringify paints it into
        // the block. `renderWaveForm` would go through a document-wide id
        // lookup, which two diagrams on one page would race.
        const onml = render.renderAny(0, value, render.waveSkin);
        const markup = render.onml.stringify(onml);
        target.innerHTML = markup;
        putCachedDiagramMarkup(cacheKey, markup);
    }
    else if (type === 'echarts') {
        renderECharts(render, target, code, mermaidTheme === 'dark', !!vector);
    }
    else if (type === 'chart') {
        renderChartJs(render, target, code);
    }
    else if (type === 'abc') {
        const { options, body } = parseDiagramBlock(code);
        applyBlockStyle(target, options);
        target.innerHTML = '';
        render.renderAbc(target, body, { responsive: 'resize' });
    }
    else if (type === 'drawio') {
        const xml = await loadDrawioDiagram(code);
        await renderDrawio(target, xml, drawioServer);
    }
    else if (type === 'matplotlib') {
        if (!renderExternalDiagram) {
            throw new Error(
                'Matplotlib diagrams need a local Python — enable them in the preferences.',
            );
        }
        await renderExternalDiagram(type, code, target);
    }
}
