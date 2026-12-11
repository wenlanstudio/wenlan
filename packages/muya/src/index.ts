export { CODE_RUN_EVENT } from './config';
export { SELECT_ALL_PARTIAL_EVENT } from './config';
export { PREVIEW_DOMPURIFY_CONFIG } from './config';
export type { ISerializedHistory } from './history';

export type { ILocale } from './i18n/types';
export { de, en, es, fr, ja, ko, nl, pt, ru, tr, zhCN, zhTW } from './locales';
export { Muya } from './muya';
export type { TableActionType } from './muya';
export type { IMatch, IReplaceOption, ISearchOption } from './search/types';
export type { IIndexCursor } from './selection/offsetCursor';
export type { IHistorySelection, IPublicCursorInput, ISelectionRect } from './selection/types';
export type { ITocItem } from './state/getTOC';
export { MarkdownToHtml } from './state/markdownToHtml';
export { renderToStaticHTML } from './state/renderToStaticHTML';
export type { IRenderToStaticHTMLOptions } from './state/renderToStaticHTML';
export type { TState } from './state/types';

export type { IMuyaOptions } from './types';
export { CodeBlockLanguageSelector } from './ui/codeBlockLanguageSelector';
// Export ui tools.
export { EmojiSelector } from './ui/emojiSelector';
export { FootnoteTool } from './ui/footnoteTool';
export { ImageEditTool } from './ui/imageEditTool';
export { ImagePathPicker } from './ui/imagePicker';
export type { IImagePathSuggestion } from './ui/imagePicker';

export { ImageToolBar } from './ui/imageToolbar';
export { InlineFormatToolbar } from './ui/inlineFormatToolbar';
export { default as LinkTools } from './ui/linkTools';
export { ParagraphFrontButton } from './ui/paragraphFrontButton';
export { ParagraphFrontMenu } from './ui/paragraphFrontMenu';
export { ParagraphQuickInsertMenu } from './ui/paragraphQuickInsertMenu';
export { PreviewToolBar } from './ui/previewToolBar';
export type { IPreviewDiagramPayload } from './ui/previewToolBar';
export { default as TableChessboard } from './ui/tableChessboard';
export { TableColumnToolbar } from './ui/tableColumnToolbar';
export { TableDragBar } from './ui/tableDragBar';
export { TableRowColumMenu } from './ui/tableRowColumMenu';
export { postProcessColumns } from './utils/columns/postProcess';
export {
    analyzeColumns,
    hasColumnMarkers,
    MDCOLS_ATTR,
    parseMarker,
    parseRatio,
    placeholderHtml,
    RATIO_ATTR,
    transformColumnTokens,
} from './utils/columns/syntax';
export type { ColumnAnalysis, ColumnDiagnostic, ColumnGroup, ColumnMarkerInfo, ColumnRule, StructToken } from './utils/columns/syntax';
export { drawioEmbedUrl, exportDrawio, loadDrawioDiagram, renderDrawio } from './utils/diagram/drawio';
export { diagramLangs, diagramTypeOfLang } from './utils/diagram/fence';
export type { IQuizAnswerPayload, IQuizInteractionOptions } from './utils/diagram/quizCard';
export { renderDiagramForExport } from './utils/diagram/render';
export type { IExportRenderOptions, IRenderOptions } from './utils/diagram/render';
// DOM → block lookup: every rendered element carries its owning block via
// `attachDOMNode`; hosts use this to resolve a click target to a block (e.g.
// the read-only lenses' double-click-to-edit jump resolves the clicked block,
// then re-queries it by path after the re-render that a readOnly toggle
// triggers). Returns `undefined` for elements outside the block tree.
export { getBlock } from './utils/dom';
export type { IImageInfo } from './utils/image';
export { getImageInfo } from './utils/image';
export { escapeHTML, sanitize, unescapeHTML, wordCount } from './utils/index';
export { generateGithubSlug } from './utils/slug';
// Author-supplied `<svg>` sizing (html-block preview + desktop's svg-fence
// vector injection share one implementation) and the sanitizer profile hosts
// must reuse, so injected svg passes the same allowlist as previews do.
export { normalizeSvgSize } from './utils/svg';
