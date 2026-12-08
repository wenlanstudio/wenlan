import type { Muya } from '../../../muya';
import type { IDiagramState, TDiagramType, TState } from '../../../state/types';
import { fromEvent } from 'rxjs';
import { CLASS_NAMES, PREVIEW_DOMPURIFY_CONFIG } from '../../../config';
import { sanitize } from '../../../utils';
import { finalizeRenderedDiagram, renderDiagram } from '../../../utils/diagram/render';
import { hasTextSelectionIn } from '../../../utils/dom';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';

const debug = logger('diagramPreview:');

class DiagramPreview extends Parent {
    private _code: string;
    private _type: TDiagramType;
    private _cancelFinalize: (() => void) | null = null;
    static override blockName = 'diagram-preview';

    static create(muya: Muya, state: IDiagramState) {
        const diagramPreview = new DiagramPreview(muya, state);

        return diagramPreview;
    }

    override get path() {
        debug.warn('You can never call `get path` in diagramPreview');
        return [];
    }

    constructor(muya: Muya, { text, meta }: IDiagramState) {
        super(muya);
        this.tagName = 'div';
        this._code = text;
        this._type = meta.type;
        this.classList = ['mu-diagram-preview'];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this._attachDOMEvents();
        this.update();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in diagramPreview');
        return {} as TState;
    }

    private _attachDOMEvents() {
        const clickObservable = fromEvent(this.domNode!, 'click');
        clickObservable.subscribe(this.clickHandler.bind(this));
    }

    clickHandler(event: Event) {
        // A drag that selected the error text ends in a click too. Moving the
        // caret here would throw the selection away, and a reader who cannot
        // select the message cannot copy it out of the preview at all.
        if (hasTextSelectionIn(this.domNode!))
            return;

        event.preventDefault();
        event.stopPropagation();

        if (this.parent == null)
            return;

        // The source container stays collapsed until the block is active. Set
        // the state explicitly here rather than waiting for the focus/blur
        // rAF: setCursor() needs the expanded, in-flow node to place a real
        // caret whose rect is on the block, not on a zero-height one.
        this.parent.active = true;

        const cursorBlock = this.parent.firstContentInDescendant();
        cursorBlock?.setCursor(0, 0);
    }

    /**
     * Re-render after the block's fence language changed. The type is captured
     * when the preview is built, so editing the language marker has to hand the
     * new one over.
     */
    setType(type: TDiagramType): void {
        if (type === this._type)
            return;

        this._type = type;
        void this.update();
    }

    async update(code = this._code) {
        const { i18n } = this.muya;
        if (this._code !== code)
            this._code = code;

        // A previous render may still be waiting for its `<svg>`; it must not
        // describe whatever this one puts in its place.
        this._cancelFinalize?.();
        this._cancelFinalize = null;
        this.domNode!.removeAttribute('role');
        this.domNode!.removeAttribute('aria-label');

        if (code) {
            this.domNode!.innerHTML = i18n.t('Loading...');
            const {
                mermaidTheme,
                vegaTheme,
                plantumlServer,
                sequenceTheme,
                drawioServer,
                renderExternalDiagram,
                quizInteraction,
            } = this.muya.options;
            const { _type: type } = this;

            try {
                await renderDiagram({
                    target: this.domNode!,
                    code,
                    type,
                    mermaidTheme,
                    vegaTheme,
                    plantumlServer,
                    sequenceTheme,
                    drawioServer,
                    renderExternalDiagram,
                    // 题卡的徽章与揭晓按钮用界面语言；其余图表类型不用此字段
                    translate: (key: string) => i18n.t(key),
                    // 考试卷注入的交互态回调/草稿恢复态；教师版为 undefined（展示卡）
                    quizInteraction,
                });
                this._cancelFinalize = finalizeRenderedDiagram(this.domNode!, i18n.t('Diagram'));
            }
            catch (error) {
                const detail
                    = error instanceof Error ? error.message : String(error);
                debug.error(`render ${type} diagram failed: ${detail}`);
                this.domNode!.innerHTML = `<div class="mu-diagram-error">&lt; ${i18n.t(
                    'Invalid Diagram Code',
                )} &gt;<div class="mu-diagram-error-detail">${sanitize(
                    detail,
                    PREVIEW_DOMPURIFY_CONFIG,
                    true,
                )}</div></div>`;
            }
        }
        else {
            this.domNode!.innerHTML = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt; ${i18n.t(
                'Empty Diagram',
            )} &gt;</div>`;
        }
    }
}

export default DiagramPreview;
