import type { Muya } from '../muya';
import type { IMuyaOptions } from '../types';
import type { ColumnDiagnostic } from '../utils/columns/syntax';
import githubMarkdownCss from 'github-markdown-css/github-markdown-light.css?inline';
import katexCss from 'katex/dist/katex.css?inline';
import prismCss from 'prismjs/themes/prism.css?inline';
import exportStyle from '../assets/styles/exportStyle.css?inline';
import { EXPORT_DOMPURIFY_CONFIG } from '../config';
import { isHTMLElement, sanitize, unescapeHTML } from '../utils';
import { postProcessColumns } from '../utils/columns/postProcess';
import { analyzeColumns } from '../utils/columns/syntax';

import loadRenderer from '../utils/diagram';
import { diagramTypeOfLang } from '../utils/diagram/fence';
import { renderDiagram } from '../utils/diagram/render';
import { getHighlightHtml } from '../utils/marked';
import { sanitizeExportHtml } from '../utils/sanitizeExportHtml';
import { generateGithubSlug } from '../utils/slug';
import { transformFootnotes } from './transformFootnotes';

// The core stylesheets (github-markdown-css, katex, prism) are inlined into the
// exported document so the output is fully self-contained and renders offline /
// behind CSP / air-gapped — see `generate`. Linking them from a CDN left a
// saved `.html` file unstyled with no network access, a regression for an
// offline desktop editor. Callers that explicitly want the lighter CDN-linked
// shell can opt in via `generate({ inlineStyles: false })`.

// CDN `<link>` tags used when `inlineStyles` is disabled. Kept verbatim from
// the previous default so the opt-out path is byte-identical to the old output.
const CDN_STYLESHEET_LINKS = `  <!-- https://cdnjs.com/libraries/github-markdown-css -->
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/5.2.0/github-markdown-light.css" integrity="sha512-n5zPz6LZB0QV1eraRj4OOxRbsV7a12eAGfFcrJ4bBFxxAwwYDp542z5M0w24tKPEhKk2QzjjIpR5hpOjJtGGoA==" crossorigin="anonymous" referrerpolicy="no-referrer" />
  <!-- https://katex.org/docs/browser -->
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css" integrity="sha384-GvrOXuhMATgEsSwCs4smul74iXGOixntILdUW9XmUC6+HX0sLNAK3q71HotJqlAn" crossorigin="anonymous">
  <!-- https://cdnjs.com/libraries/prism -->
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/prism/9000.0.1/themes/prism.min.css" integrity="sha512-/mZ1FHPkg6EKcxo0fKXF51ak6Cr2ocgDi5ytaTBjsQZIH/RNs6GF6+oId/vPe3eJB836T36nXwVh/WBl/cWT4w==" crossorigin="anonymous" referrerpolicy="no-referrer" />`;

// Appended after `exportStyle` when `softNewlineAsSpace` is on. Same selector as
// the soft-break rule in exportStyle.css, but placed later so it wins and resets
// `white-space` to `normal`, collapsing a bare `\n` in a paragraph or tight list
// item to a space (CommonMark's soft-break behaviour) instead of a line break.
const SOFT_NEWLINE_AS_SPACE_OVERRIDE = `
.markdown-body p,
.markdown-body li:not(:has(> p)) {
    white-space: normal;
}
`;

/**
 * Anything that carries the engine options. The class only ever reads
 * `.options`, so the desktop Columns preview (§4.4 #3) can pass a plain
 * options object instead of instantiating a whole editor for rendering.
 */
export interface IMuyaOptionsLike { options: Partial<IMuyaOptions> }

export class MarkdownToHtml {
    private _exportContainer: HTMLDivElement | null = null;

    /**
     * Column format diagnostics for the current markdown (§4.1 #7). The list is
     * rebuilt by `renderHtml`; consumers that want to show them (the desktop
     * columns view) read it from there. Empty for documents without markers.
     */
    warnings: ColumnDiagnostic[] = [];

    constructor(public markdown: string, private _muya?: Muya | IMuyaOptionsLike) {}

    /** 题卡徽章用界面语言；宿主只给了 options（无 i18n）时回退英文键名。 */
    private get _translate(): ((key: string) => string) | undefined {
        const muya = this._muya;
        return muya && 'i18n' in muya && muya.i18n ? (key: string) => muya.i18n.t(key) : undefined;
    }

    private async _renderMermaid() {
        const codes = this._exportContainer!.querySelectorAll(
            'code.language-mermaid',
        );
        for (const code of codes) {
            const preEle = code.parentNode;
            if (!isHTMLElement(preEle))
                continue;
            const mermaidContainer = document.createElement('div');
            mermaidContainer.innerHTML = sanitize(
                unescapeHTML(code.innerHTML),
                EXPORT_DOMPURIFY_CONFIG,
                true,
            ) as string;
            mermaidContainer.classList.add('mermaid');
            preEle.replaceWith(mermaidContainer);
        }
        const nodes = [...this._exportContainer!.querySelectorAll('div.mermaid')];
        if (nodes.length === 0)
            return;

        const mermaid = await loadRenderer('mermaid');
        // We only export light theme, so set mermaid theme to `default`, in the future, we can choose which theme to export.
        mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: 'default',
        });
        // Render each diagram in isolation: `mermaid.run` rejects the whole
        // batch on the first parse error, so one invalid diagram used to abort
        // the entire export (#4812). Contain the failure to that diagram and
        // fall back to the same placeholder the other diagram renderers use.
        for (const node of nodes) {
            try {
                await mermaid.run({ nodes: [node] });
            }
            catch {
                node.innerHTML = '< Invalid Diagram >';
            }
        }
        if (this._muya) {
            mermaid.initialize({
                securityLevel: 'strict',
                theme: this._muya.options.mermaidTheme,
            });
        }
    }

    private async _renderDiagram() {
        // mermaid is absent on purpose: its marked extension renders it.
        // drawio is absent too: the export is a static HTML file with no host
        // to drive the embed editor's postMessage protocol, so a frame here
        // would come up empty — the fenced source is the honest fallback.
        const languages = [
            'vega-lite',
            'plantuml',
            'flowchart',
            'sequence',
            'dot',
            'graphviz',
            'wavedrom',
            'echarts',
            'chart',
            'chartjs',
            'abc',
            'matplotlib',
            'svg',
        ];
        const selector = languages.map(lang => `code.language-${lang}`).join(', ');
        const codes = this._exportContainer!.querySelectorAll(selector);
        const options = this._muya?.options;

        for (const code of codes) {
            const rawCode = unescapeHTML(code.innerHTML);
            const lang = /language-([\w-]+)/.exec(code.className)?.[1] ?? '';
            const functionType = diagramTypeOfLang(lang);
            if (!functionType)
                continue;

            const preParent = code.parentNode;
            if (!isHTMLElement(preParent))
                continue;

            const diagramContainer = document.createElement('div');
            diagramContainer.classList.add(functionType);
            preParent.replaceWith(diagramContainer);

            try {
                // One render path for preview and export; the export container
                // only pins the vega theme to a light one.
                await renderDiagram({
                    type: functionType,
                    code: rawCode,
                    target: diagramContainer,
                    mermaidTheme: options?.mermaidTheme ?? 'default',
                    vegaTheme: 'latimes', // only render light theme
                    plantumlServer: options?.plantumlServer ?? '',
                    sequenceTheme: options?.sequenceTheme ?? 'hand',
                    drawioServer: options?.drawioServer ?? 'https://embed.diagrams.net',
                    renderExternalDiagram: options?.renderExternalDiagram,
                    // 题卡徽章用界面语言（无 i18n 实例时 quizCard 回退英文键名）
                    translate: this._translate,
                    // The result is written out as an HTML file, and a canvas
                    // copied as markup is an empty rectangle.
                    vector: true,
                });
            }
            catch {
                diagramContainer.innerHTML = '< Invalid Diagram >';
            }
        }
    }

    // Assign a github-compatible slug `id` to every `<h1>..<h6>` in the
    // export container. Headings that already carry an explicit id (none today,
    // but defensive) are left as-is and reserve that id. Duplicates are
    // deduplicated by incrementing a `-N` suffix until the *full* candidate id
    // is unused — so a later heading whose text already looks like an earlier
    // `-N` slug (e.g. `heading`, `heading`, `heading-1`) still resolves to a
    // unique anchor, matching github.
    private _injectHeadingIds(container: HTMLElement) {
        const headings = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
        const seen = new Set<string>();

        // Reserve any pre-existing ids first so generated slugs never collide
        // with them.
        for (const heading of headings) {
            if (heading.id)
                seen.add(heading.id);
        }

        for (const heading of headings) {
            if (heading.id)
                continue;

            const base = generateGithubSlug(heading.textContent ?? '') || 'heading';
            let slug = base;
            let n = 1;
            while (seen.has(slug))
                slug = `${base}-${n++}`;

            seen.add(slug);
            heading.id = slug;
        }
    }

    // render pure html by marked
    async renderHtml() {
        const footnote = this._muya?.options?.footnote ?? false;
        let html = getHighlightHtml(this.markdown, {
            superSubScript: this._muya?.options?.superSubScript ?? true,
            footnote,
            texMathGfm: this._muya?.options?.texMathGfm ?? false,
            texMathSingleBackslash: this._muya?.options?.texMathSingleBackslash ?? false,
            texMathDoubleBackslash: this._muya?.options?.texMathDoubleBackslash ?? false,
            texMathDollars: this._muya?.options?.texMathDollars ?? true,
            highlightSyntax: this._muya?.options?.highlightSyntax ?? false,
            inlineDiff: this._muya?.options?.inlineDiff ?? false,
            multilineBlockquote: this._muya?.options?.multilineBlockquote ?? false,
            // §3.1 — opt-in so the conformance path (`renderToStaticHTML`) is
            // untouched. Only this export/print/PDF path turns markers into
            // placeholder elements.
            columns: true,
        });

        // Post-process footnotes into the standard GFM / pandoc shape (inline
        // numbered <sup> refs + bottom <section class="footnotes"> with
        // backrefs). Must run before DOMPurify strips the `data-identifier`
        // marker the marked footnote extension emits.
        if (footnote)
            html = transformFootnotes(html);

        html = sanitizeExportHtml(html);

        const exportContainer = (this._exportContainer
            = document.createElement('div'));
        exportContainer.classList.add('mu-render-container');
        exportContainer.innerHTML = html;
        document.body.appendChild(exportContainer);

        let result: string;
        try {
            // §4.1 — column post-processing, before mermaid / heading ids so
            // those passes see the final structure. Diagnostics come from
            // `analyzeColumns` (the source-level truth that knows line
            // numbers); this pass only appends anything it had to repair on
            // its own, which is normally nothing.
            this.warnings = [
                ...analyzeColumns(this.markdown).diagnostics,
                ...postProcessColumns(exportContainer),
            ];

            // render only render the light theme of mermaid and diagram...
            await this._renderMermaid();
            await this._renderDiagram();

            // Inject github-compatible slug ids onto exported headings so the
            // exported document's [TOC] / `getHtmlToc` `href="#slug"` anchors
            // resolve. Scoped to this export DOM path — the conformance
            // renderer (`renderToStaticHTML`) is deliberately left untouched.
            this._injectHeadingIds(exportContainer);

            result = exportContainer.innerHTML;
        }
        finally {
            exportContainer.remove();
            this._exportContainer = null;
        }

        // hack to add arrow marker to output html
        // TODO: JOCS, are these codes still needed?
        const paths = document.querySelectorAll('path[id^=raphael-marker-]');
        const def = '<defs style="-webkit-tap-highlight-color: rgba(0, 0, 0, 0);">';
        result = result.replace(def, () => {
            let str = '';
            for (const path of paths)
                str += path.outerHTML;

            return `${def}${str}`;
        });

        return `<article class="markdown-body">${result}</article>`;
    }

    /**
     * Get HTML with style.
     *
     * @param options Document options.
     * @param options.title Document `<title>`.
     * @param options.extraCSS Extra CSS appended after the base stylesheets.
     * @param options.inlineStyles Inline the core stylesheets so the output is
     * self-contained and renders offline (default `true`); pass `false` to fall
     * back to CDN `<link>` tags.
     * @param options.dir Text direction set on the root `<html>` (`rtl` / `auto`);
     * `ltr` is the HTML default and stays implicit.
     */
    async generate(
        options: {
            title?: string;
            extraCSS?: string;
            inlineStyles?: boolean;
            dir?: string;
        } = {},
    ) {
        const html = await this.renderHtml();
        const { embedExportFonts } = await import('../utils/embedExportFonts');

        // `extraCSS` may changed in the mean time.
        const { title = '', extraCSS = '', inlineStyles = true, dir } = options;

        // The full export stylesheet always ships; when softNewlineAsSpace is on
        // a single later override collapses paragraph / tight-list soft breaks to
        // spaces without disturbing any other export rule.
        const exportStyleFinal = this._muya?.options.softNewlineAsSpace
            ? exportStyle + SOFT_NEWLINE_AS_SPACE_OVERRIDE
            : exportStyle;

        // Mirror the editor's text direction onto the exported document so RTL
        // documents export right-to-left (#4553). LTR is the HTML default, so it
        // stays implicit to keep existing exports byte-identical.
        const dirAttr = dir === 'rtl' || dir === 'auto' ? ` dir="${dir}"` : '';

        let baseStyles: string;
        if (inlineStyles) {
            baseStyles = [githubMarkdownCss, embedExportFonts(katexCss), prismCss]
                .map(css => `  <style>${css}</style>`)
                .join('\n');
        }
        else {
            baseStyles = CDN_STYLESHEET_LINKS;
        }

        return `<!DOCTYPE html>
<html lang="en"${dirAttr}>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${sanitize(title, EXPORT_DOMPURIFY_CONFIG, true)}</title>
${baseStyles}
  <style>${embedExportFonts(exportStyleFinal)}</style>
  <style>${extraCSS}</style>
</head>
<body>
  ${html}
</body>
</html>`;
    }
}
