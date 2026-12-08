import { relaxJson } from './blockSource';

/**
 * quizCard.ts — 题面 JSON 围栏（```quiz-single 一族，C′）→ 题卡 DOM。
 *
 * 与其它图表同一管线：围栏语言 → 卡片，复用 diagram 块的只读预览区。区别在
 * 零外部依赖——纯 DOM + CSS，不进 loadRenderer，离线 e2e 与导出都安全。
 *
 * 解析宽容度与 md2slides 发布门同一份 relaxJson 逻辑（chart/wavedrom 口径），
 * 结构坏掉时 throw——diagramPreview 的 catch 接住，照 `< Invalid Diagram Code >`
 * 的既有样式把原因亮给老师，不静默吞笔误。
 *
 * 答案/解析默认收起（秘密边界：教师版可见但要揭晓），「揭晓」按钮切换显示；
 * 点击按钮必须拦住冒泡——preview 的 click 语义是「展开 JSON 源码编辑」，
 * 揭晓不该把源码面板拽出来。
 *
 * 显示层的答案归一是发布门（md2slides normalizeJsonAnswer）的镜像：这里只
 * 负责「点亮正确项」，判分与入库一律以发布门为准。
 */

const QUIZ_CARD_TYPES: ReadonlySet<string> = new Set([
    'quiz-single',
    'quiz-multi',
    'quiz-fill',
    'quiz-essay',
]);

const FENCE_DEFAULT_TYPE: Readonly<Record<string, string>> = {
    'quiz-single': 'single',
    'quiz-multi': 'multi',
    'quiz-fill': 'fill',
    'quiz-essay': 'essay',
};

/** 题型 → i18n 键。 */
const TYPE_KEYS: Readonly<Record<string, string>> = {
    single: 'Single Choice',
    multi: 'Multiple Choice',
    judge: 'True or False',
    fill: 'Fill in the Blank',
    essay: 'Short Answer',
};

interface IQuizCardSpec {
    id?: unknown;
    type?: unknown;
    stem?: unknown;
    options?: unknown;
    answer?: unknown;
    point?: unknown;
    difficulty?: unknown;
    kp?: unknown;
    explain?: unknown;
}

/** 解析完的展示视图：kind 决定卡片形态，correctIndexes 点亮正确选项。 */
interface IResolvedQuiz {
    kind: 'single' | 'multi' | 'judge' | 'fill' | 'essay';
    stem: string;
    options: string[];
    correctIndexes: number[];
    answerText: string | null;
    explain: string | null;
    difficulty: number | null;
    kps: string[];
    point: number | null;
    id: string | null;
}

export function isQuizCardType(type: string): boolean {
    return QUIZ_CARD_TYPES.has(type);
}

// ---------------------------------------------------------------------------
// 考试交互态（ASSESSMENT-DELIVERY §五「quiz 卡」）：考试皮肤，沿用同一张卡的
// DOM/CSS 管线——renderQuizCard 的第 5 参数可选，教师版不传则完全是既有行为。
// ---------------------------------------------------------------------------

/** 卡片交互载荷：题锚点 + 当前选中项（0 基序号）或文本/代码作答。 */
export interface IQuizAnswerPayload {
    questionId: string | null;
    kind: IResolvedQuiz['kind'] | 'code';
    selected: number[];
    text: string | null;
}

export interface IQuizInteractionOptions {
    /** 选择变化（host 据此防抖上云草稿）。 */
    onSelect?: (payload: IQuizAnswerPayload) => void;
    /** 显式「提交本题」（host 调判分 API；选中 ≠ 提交，防误触锁死）。 */
    onSubmit?: (payload: IQuizAnswerPayload) => void;
    /** 草稿恢复的初始选中项（0 基序号）。 */
    initialSelected?: number[];
    /** 草稿恢复的初始代码文本（code 卡；缺省=脚手架原文）。 */
    initialText?: string;
    /**
     * 按题锚点查草稿（多题卷的正确形态）：卡片渲染时各自查各自的草稿，
     * 命中则覆盖 initialSelected/initialText。host 在开卷时注入完整草稿 map。
     */
    draftOf?: (questionId: string) => { selected?: number[]; text?: string } | undefined;
    /** 已提交：整卡只读，按钮禁用（单次作答契约）。 */
    locked?: boolean;
}

/**
 * /quiz 快插与 quiz-* 语言回车的 JSON 骨架（C′）：合法且可渲染——插入即成卡，
 * 用户只改值。刻意不带 id（ADR-26 内容寻址）与 difficulty/point（发布缺省即合理值）。
 */
const QUIZ_SKELETONS: Readonly<Record<string, object>> = {
    'quiz-single': { stem: '题干：在这里写问题？', options: ['选项一', '选项二', '选项三', '选项四'], answer: 'A' },
    'quiz-multi': { stem: '题干：以下说法正确的有（多选）？', options: ['选项一', '选项二', '选项三', '选项四'], answer: 'AB' },
    'quiz-fill': { stem: '题干中用 ______ 留出空位。', answer: '答案' },
    'quiz-essay': { stem: '题干：谈谈你的理解。', answer: '参考答案（essay 可省）' },
};

export function quizSkeletonText(fenceType: string): string {
    const spec = QUIZ_SKELETONS[fenceType] ?? QUIZ_SKELETONS['quiz-single'];
    return JSON.stringify(spec, null, 2);
}

/**
 * 把围栏块体渲染成题卡。结构坏掉时 throw（调用方转为图表错误卡）。
 * @param target 渲染目标容器
 * @param code 围栏块体（题目 JSON）
 * @param fenceType 围栏语言（quiz-single 一族）
 * @param translate i18n 函数；缺省原样返回键名（导出等无 i18n 的调用方回退英文）
 */
export function renderQuizCard(
    target: HTMLElement,
    code: string,
    fenceType: string,
    translate: (key: string) => string = key => key,
    interaction?: IQuizInteractionOptions,
): void {
    const quiz = resolveQuizSpec(code, fenceType);
    target.innerHTML = '';
    target.appendChild(buildQuizCardDom(quiz, translate, interaction));
}

// ---------------------------------------------------------------------------
// spec 解析（显示级；发布门的权威实现在 md2slides teaching-fences）
// ---------------------------------------------------------------------------

function parseQuizBody(code: string): IQuizCardSpec {
    try {
        const parsed: unknown = JSON.parse(relaxJson(code.trim()));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('quiz card body must be a JSON object');
        }
        return parsed as IQuizCardSpec;
    }
    catch (error) {
        throw new Error(
            `quiz card body is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

/** 围栏语言即题型；JSON 的 type 只收 "judge"（且只写进 quiz-single）。 */
function resolveKind(spec: IQuizCardSpec, fenceType: string): IResolvedQuiz['kind'] {
    const kind = FENCE_DEFAULT_TYPE[fenceType] as IResolvedQuiz['kind'];
    if (spec.type == null || spec.type === kind)
        return kind;
    if (kind === 'single' && spec.type === 'judge')
        return 'judge';
    throw new Error(`fence ${fenceType} does not take type=${String(spec.type)}`);
}

/** 选项：judge 补「正确/错误」，single/multi 必须有，fill/essay 禁止。 */
function resolveOptions(spec: IQuizCardSpec, kind: IResolvedQuiz['kind']): string[] {
    const takesOptions = kind === 'single' || kind === 'multi' || kind === 'judge';
    if (!takesOptions) {
        if (spec.options != null) {
            throw new Error(`quiz card type=${kind} does not take "options"`);
        }
        return [];
    }
    if (kind === 'judge') {
        // 与发布门同一口径：judge 不收 options（发布门记 problem 拒发，这里 throw）
        if (spec.options != null) {
            throw new Error('quiz card type=judge does not take "options"');
        }
        return ['正确', '错误'];
    }
    const texts = (Array.isArray(spec.options) ? spec.options : []).map(o => String(o));
    if (!texts.length) {
        throw new Error('quiz card is missing "options"');
    }
    return texts;
}

function resolveQuizSpec(code: string, fenceType: string): IResolvedQuiz {
    const spec = parseQuizBody(code);
    const kind = resolveKind(spec, fenceType);
    const stem = typeof spec.stem === 'string' ? spec.stem.trim() : '';
    if (!stem)
        throw new Error('quiz card is missing "stem"');

    const isWritten = kind === 'fill' || kind === 'essay';
    return {
        kind,
        stem,
        options: resolveOptions(spec, kind),
        correctIndexes: kind === 'judge'
            ? correctOfJudge(spec.answer)
            : kind === 'single' || kind === 'multi'
                ? correctOfChoice(spec.answer, kind)
                : [],
        answerText: isWritten && typeof spec.answer === 'string' && spec.answer.trim()
            ? spec.answer.trim()
            : null,
        explain: typeof spec.explain === 'string' && spec.explain.trim() ? spec.explain.trim() : null,
        difficulty: resolveDifficulty(spec.difficulty),
        kps: collectKps(spec.kp),
        point: typeof spec.point === 'number' && Number.isInteger(spec.point) && spec.point > 0
            ? spec.point
            : null,
        id: spec.id == null ? null : String(spec.id),
    };
}

/** single/multi：0 基序号（数字/数组）或字母串糖 → 正确项下标。认不出就空着不点亮。 */
function correctOfChoice(answer: unknown, kind: 'single' | 'multi'): number[] {
    if (answer == null)
        return [];
    const letterIndex = (text: string) => {
        const ch = text.trim().toUpperCase();
        return /^[A-F]$/.test(ch) ? ch.charCodeAt(0) - 65 : null;
    };
    if (kind === 'single') {
        if (typeof answer === 'number' && Number.isInteger(answer) && answer >= 0)
            return [answer];
        if (typeof answer === 'string') {
            if (/^\d+$/.test(answer.trim()))
                return [Number(answer.trim())];
            const index = letterIndex(answer);
            if (index != null)
                return [index];
        }
        return [];
    }
    if (Array.isArray(answer)) {
        return answer.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0);
    }
    if (typeof answer === 'string') {
        const text = answer.trim().toUpperCase();
        if (/^[A-F]+$/.test(text))
            return [...text].map(ch => ch.charCodeAt(0) - 65);
    }
    return [];
}

/**
 * 难度（五级整数星级，题库表结构设计 §3.3）：1 最易、5 最难，题卡按 ★ 个数显示。
 * 数字或数字串收在范围内，其余（含三值字符串旧口径）不显示徽章——显示级宽容。
 */
function resolveDifficulty(value: unknown): number | null {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5)
        return value;
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
        const n = Number(value.trim());
        return n >= 1 && n <= 5 ? n : null;
    }
    return null;
}

/** judge：true/"T"/"正确" → 0；false/"F"/"错误" → 1。 */
function correctOfJudge(answer: unknown): number[] {
    if (answer === true)
        return [0];
    if (answer === false)
        return [1];
    if (typeof answer !== 'string')
        return [];
    const text = answer.trim().toUpperCase();
    if (text === 'T' || text === 'TRUE' || text === '正确')
        return [0];
    if (text === 'F' || text === 'FALSE' || text === '错误')
        return [1];
    return [];
}

/** kp：字符串或字符串数组 → 去重列表（显示级宽容，不做发布门那套路径校验）。 */
function collectKps(kp: unknown): string[] {
    if (kp == null)
        return [];
    const list = Array.isArray(kp) ? kp : [kp];
    const out: string[] = [];
    for (const item of list) {
        if (typeof item !== 'string' || !item.trim())
            continue;
        const path = item.trim();
        if (!out.includes(path))
            out.push(path);
    }
    return out;
}

// ---------------------------------------------------------------------------
// DOM 组装（全程 createElement/textContent，不经过 innerHTML）
// ---------------------------------------------------------------------------

function buildQuizCardDom(
    quiz: IResolvedQuiz,
    translate: (key: string) => string,
    interaction?: IQuizInteractionOptions,
): HTMLElement {
    const card = document.createElement('div');
    card.classList.add('mu-quiz-card', `mu-quiz-${quiz.kind}`);
    card.dataset.quizId = quiz.id ?? '';

    card.appendChild(buildHead(quiz, translate));
    card.appendChild(buildBody(quiz));

    if (interaction) {
        // 考试交互态：秘密区（答案/解析/揭晓按钮）整块不出现——学生版变体已删
        // answer/explain，这里二次保证即便 JSON 残留也不泄露。
        card.classList.add('mu-quiz-interactive');
        if (interaction.locked) card.classList.add('mu-quiz-locked');
        card.appendChild(buildInteractionArea(card, quiz, translate, interaction));
    } else {
        card.appendChild(buildAnswerArea(quiz, translate));
        const button = document.createElement('button');
        button.type = 'button';
        button.classList.add('mu-quiz-reveal');
        button.textContent = translate('Reveal Answer');
        button.addEventListener('click', (event) => {
            // 揭晓是卡片内部交互：拦下冒泡，别让 preview 把 JSON 源码面板拽出来
            event.preventDefault();
            event.stopPropagation();
            const revealed = card.classList.toggle('mu-quiz-revealed');
            button.textContent = revealed ? translate('Hide Answer') : translate('Reveal Answer');
        });
        card.appendChild(button);
    }

    return card;
}

/** 交互区：选项点选（单选/多选）或文本作答（fill/essay）+ 显式提交按钮。 */
function buildInteractionArea(
    card: HTMLElement,
    quiz: IResolvedQuiz,
    translate: (key: string) => string,
    interaction: IQuizInteractionOptions,
): HTMLElement {
    const area = document.createElement('div');
    area.classList.add('mu-quiz-interaction');
    const locked = interaction.locked === true;
    const draft = quiz.id ? interaction.draftOf?.(quiz.id) : undefined;
    const initialSelected = draft?.selected ?? interaction.initialSelected;
    const selected = new Set<number>(initialSelected ?? []);

    const payload = (): IQuizAnswerPayload => ({
        questionId: quiz.id,
        kind: quiz.kind,
        selected: [...selected].sort((a, b) => a - b),
        text: (area.querySelector('.mu-quiz-input') as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? null,
    });
    const fireSelect = () => interaction.onSelect?.(payload());

    if (quiz.kind === 'fill' || quiz.kind === 'essay') {
        const input = document.createElement(quiz.kind === 'essay' ? 'textarea' : 'input');
        input.classList.add('mu-quiz-input');
        if (quiz.kind === 'fill') (input as HTMLInputElement).type = 'text';
        input.setAttribute('aria-label', translate('Your Answer'));
        input.placeholder = translate('Your Answer');
        input.disabled = locked;
        input.addEventListener('input', fireSelect);
        area.appendChild(input);
    } else {
        const list = card.querySelector('.mu-quiz-options');
        // 复用 buildBody 已渲染的选项 DOM，把它们变成可点（同一套 DOM，不写第二套）
        const options = list ?? document.createElement('div');
        options.classList.add('mu-quiz-interactive-options');
        options.querySelectorAll('.mu-quiz-option').forEach((el, index) => {
            const option = el as HTMLElement;
            if (selected.has(index)) option.classList.add('mu-quiz-selected');
            option.setAttribute('role', quiz.kind === 'multi' ? 'checkbox' : 'radio');
            option.setAttribute('aria-checked', String(selected.has(index)));
            option.tabIndex = locked ? -1 : 0;
            const toggle = () => {
                if (locked) return;
                if (quiz.kind === 'multi') {
                    if (selected.has(index)) selected.delete(index); else selected.add(index);
                } else {
                    selected.clear();
                    selected.add(index);
                }
                options.querySelectorAll('.mu-quiz-option').forEach((other, i) => {
                    const o = other as HTMLElement;
                    o.classList.toggle('mu-quiz-selected', selected.has(i));
                    o.setAttribute('aria-checked', String(selected.has(i)));
                });
                fireSelect();
            };
            option.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                toggle();
            });
            option.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle();
                }
            });
        });
        if (!list) area.appendChild(options); // fill/essay 无选项列表时不会被调用
    }

    const submit = document.createElement('button');
    submit.type = 'button';
    submit.classList.add('mu-quiz-submit');
    submit.textContent = locked ? translate('Submitted') : translate('Submit Answer');
    submit.disabled = locked;
    submit.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (locked) return;
        interaction.onSubmit?.(payload());
    });
    area.appendChild(submit);
    return area;
}

function buildHead(quiz: IResolvedQuiz, translate: (key: string) => string): HTMLElement {
    const head = document.createElement('div');
    head.classList.add('mu-quiz-head');

    const typeBadge = document.createElement('span');
    typeBadge.classList.add('mu-quiz-badge');
    typeBadge.textContent = translate(TYPE_KEYS[quiz.kind]);
    head.appendChild(typeBadge);

    if (quiz.difficulty) {
        const chip = document.createElement('span');
        chip.classList.add('mu-quiz-chip', 'mu-quiz-difficulty');
        // 五级星级：★ 个数即难度（1 最易、5 最难）；title 给数值便于精确读数
        chip.textContent = '★'.repeat(quiz.difficulty);
        chip.title = `${quiz.difficulty} / 5`;
        head.appendChild(chip);
    }
    for (const kp of quiz.kps) {
        const chip = document.createElement('span');
        chip.classList.add('mu-quiz-chip');
        chip.textContent = kp;
        head.appendChild(chip);
    }
    if (quiz.point != null) {
        const point = document.createElement('span');
        point.classList.add('mu-quiz-point');
        point.textContent = `${quiz.point} ${translate('pts')}`;
        head.appendChild(point);
    }

    if (quiz.id) {
        const id = document.createElement('span');
        id.classList.add('mu-quiz-id');
        id.textContent = quiz.id;
        head.appendChild(id);
    }
    return head;
}

function buildBody(quiz: IResolvedQuiz): HTMLElement {
    const body = document.createElement('div');
    body.classList.add('mu-quiz-body');

    const stem = document.createElement('div');
    stem.classList.add('mu-quiz-stem');
    stem.textContent = quiz.stem;
    body.appendChild(stem);

    if (quiz.options.length) {
        const list = document.createElement('div');
        list.classList.add('mu-quiz-options');
        const showJudgeGlyph = quiz.kind === 'judge';
        quiz.options.forEach((text, index) => {
            const option = document.createElement('div');
            option.classList.add('mu-quiz-option');
            if (quiz.correctIndexes.includes(index))
                option.classList.add('mu-quiz-correct');

            const marker = document.createElement('span');
            marker.classList.add('mu-quiz-marker');
            option.appendChild(marker);

            const letter = document.createElement('span');
            letter.classList.add('mu-quiz-letter');
            // 判断题用 ✓/✗ 代替字母；其余按书写顺序出 A–F
            letter.textContent = showJudgeGlyph ? (index === 0 ? '✓' : '✗') : String.fromCharCode(65 + index);
            option.appendChild(letter);

            const textEl = document.createElement('span');
            textEl.classList.add('mu-quiz-text');
            textEl.textContent = text;
            option.appendChild(textEl);

            list.appendChild(option);
        });
        body.appendChild(list);
    }
    return body;
}

function buildAnswerArea(quiz: IResolvedQuiz, translate: (key: string) => string): HTMLElement {
    const area = document.createElement('div');
    area.classList.add('mu-quiz-answer');

    const line = document.createElement('div');
    line.classList.add('mu-quiz-answer-line');
    if (quiz.kind === 'fill' || quiz.kind === 'essay') {
        line.textContent = `${translate('Answer')}：${quiz.answerText ?? '—'}`;
    }
    else if (quiz.correctIndexes.length) {
        const shown = quiz.correctIndexes
            .map(index => quiz.kind === 'judge'
                ? (index === 0 ? '✓' : '✗')
                : String.fromCharCode(65 + index))
            .join('、');
        const suffix = quiz.kind === 'judge' ? '' : ` · ${quiz.correctIndexes.map(i => quiz.options[i]).join('、')}`;
        line.textContent = `✓ ${translate('Correct answer')}：${shown}${suffix}`;
    }
    else {
        line.textContent = `✓ ${translate('Correct answer')}：—`;
    }
    area.appendChild(line);

    if (quiz.explain) {
        const explain = document.createElement('div');
        explain.classList.add('mu-quiz-explain');
        const label = document.createElement('span');
        label.classList.add('mu-quiz-explain-label');
        label.textContent = translate('Explanation');
        explain.appendChild(label);
        const text = document.createElement('span');
        text.classList.add('mu-quiz-explain-text');
        text.textContent = quiz.explain;
        explain.appendChild(text);
        area.appendChild(explain);
    }
    return area;
}
