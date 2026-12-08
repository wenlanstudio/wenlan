import type { TDiagramType, TState } from './state/types';

export type TExternalDiagramRenderer = (
    type: TDiagramType,
    code: string,
    target: HTMLElement,
) => Promise<void>;

export interface IMuyaOptions {
    fontSize: number;
    lineHeight: number;
    editorFontFamily?: string;
    codeFontSize?: number;
    codeFontFamily?: string;
    wrapCodeBlocks?: boolean;
    focusMode: boolean;
    trimUnnecessaryCodeBlockEmptyLines: boolean;
    preferLooseListItem: boolean;
    autoPairBracket: boolean;
    autoPairMarkdownSyntax: boolean;
    autoPairQuote: boolean;
    bulletListMarker: string;
    orderListDelimiter: string;
    tabSize: number;
    codeBlockLineNumbers: boolean;
    listIndentation: number;
    frontMatter: boolean;
    frontmatterType: string; // '-' | '+' | ';' | '{';
    mermaidTheme: string;
    vegaTheme: string;
    plantumlServer: string;
    sequenceTheme: 'hand' | 'simple';
    /** Base URL of a drawio webapp the `drawio` diagrams render against. */
    drawioServer: string;
    /**
     * Out-of-process renderers the host application provides (matplotlib needs
     * a local Python). Absent in standalone muya, where those types then
     * report that they cannot render.
     */
    renderExternalDiagram?: TExternalDiagramRenderer;
    hideQuickInsertHint: boolean;
    hideLinkPopup: boolean;
    autoCheck: boolean;
    spellcheckEnabled: boolean;
    spellcheckHideMarks: boolean;
    superSubScript: boolean;
    footnote: boolean;
    texMathDollars: boolean;
    texMathGfm: boolean;
    texMathSingleBackslash: boolean;
    texMathDoubleBackslash: boolean;
    highlightSyntax: boolean;
    inlineDiff: boolean;
    multilineBlockquote: boolean;
    /**
     * How a column group (`<!-- begin --> … <!-- end -->`) is laid out:
     * `flat` renders it like the same text without the grouping (Page view),
     * `columns` lays its columns out side by side (Columns view). The block
     * tree is identical either way, so the undo history survives a view
     * switch. See `utils/columns/DESIGN.md`.
     */
    columnsLayout: 'flat' | 'columns';
    /**
     * Hard-layout projection (paper / A4). Marks the editor root with
     * `mu-paper-layout` so view-scoped CSS can differ from the free-flowing
     * editing views: media that declares its own size (raw `<svg>` blocks,
     * ` ```svg ` fences) renders true-size there and is clamped to the page
     * width, while the editing views (default + columns) keep it unclamped
     * with horizontal scrolling. Purely presentational — the block tree and
     * pagination measure the same DOM either way.
     */
    paperLayout?: boolean;
    softNewlineAsSpace: boolean;
    autoMoveCheckedToEnd: boolean;
    disableHtml: boolean;
    /**
     * Read-only lock: the document content cannot be edited. Enforced at three
     * layers — the editable surface (`contenteditable="false"` on the container
     * and every content block), the editor's event dispatch (input / keydown /
     * composition / paste never reach the blocks), and the state commit
     * (`JSONState` drops queued edit operations). Toggling via `setOptions`
     * re-renders the block tree so the surface follows.
     */
    readOnly: boolean;
    locale: {
        name: string;
        resource: {
            [key: string]: string;
        };
    };
    json?: TState[];
    markdown?: string;
    /**
     * Resolve the OS clipboard to a local file path on paste.
     *
     * When the user pastes and the system clipboard holds a file (for
     * example an image copied from a file manager rather than image bytes),
     * the embedder resolves it to an absolute path. If this hook is provided
     * and returns a non-empty path with an image extension, muya inserts that
     * path as an inline image at the cursor instead of running the default
     * text/HTML paste. Return `''` to fall through to the normal paste flow.
     */
    clipboardFilePath?: () => Promise<string>;
    /**
     * Read the OS clipboard's plain text for "Paste as Plain Text".
     *
     * The embedder supplies this because Chromium removed programmatic
     * clipboard reads via `document.execCommand('paste')`, and a sandboxed
     * renderer cannot reach the system clipboard directly. Electron embedders
     * typically wire this to an IPC bridge over the native `clipboard` module.
     * When omitted, muya falls back to `navigator.clipboard.readText()`.
     */
    clipboardText?: () => Promise<string>;
    /**
     * Fetch HTML for pasted HTTP(S) links when the host can bypass browser
     * CSP/CORS restrictions. Muya parses the title and falls back to the URL
     * after 1.5 seconds or on failure. Without this hook, browser fetch is used.
     * Return an empty string when the response is unavailable or is not HTML.
     */
    fetchLinkHtml?: (url: string) => Promise<string>;
    /**
     * Persist an image per the embedder's insert preference (copy into the
     * document's assets folder, upload to an image host, or keep the path) and
     * resolve to the src that should be written into the document.
     *
     * Invoked on paste — both when a clipboard FILE path is resolved and when
     * an in-memory bitmap is read from `clipboardData` — by the image-edit
     * toolbar, and by the drag-and-drop image handler, so a dropped local image
     * file is persisted exactly like one inserted through the toolbar. `src` is
     * an absolute local path (or a `data:` URL for a freshly pasted bitmap).
     * Returning the original `src` keeps the path as-is; omitting the hook uses
     * the raw `src` verbatim.
     */
    imageAction?: (state: IImageActionState) => Promise<string>;
    /**
     * Resolve a dropped `File` to a local filesystem path.
     *
     * The DnD `DataTransfer` exposes a `File` object but not its on-disk
     * path; only the embedder (e.g. Electron's `webUtils.getPathForFile`)
     * can resolve it. Provide this hook to enable dropping a local image
     * file into the document. Return `''` when no path is available.
     */
    getPathForFile?: (file: File) => string;

    /**
     * 题卡考试交互态（ASSESSMENT-DELIVERY §五）：host 注入选择/提交回调与草稿恢复态。
     * 教师版不传 → quizCard 保持既有展示卡（揭晓按钮）行为；导出链永不传此项。
     */
    quizInteraction?: import('./utils/diagram/quizCard').IQuizInteractionOptions;
}

/**
 * Image descriptor passed to {@link IMuyaOptions.imageAction}. Mirrors the
 * `{ src, alt, title }` shape used by the image-edit toolbar.
 */
export interface IImageActionState {
    /** Image source — an absolute local path or a `data:` URL for a bitmap. */
    src: string;
    /** Image alt text. */
    alt: string;
    /** Image title. */
    title: string;
}

export type Nullable<T> = T | null | undefined | void;
