import { parseQuizSpec } from '@wenlanstudio/quiz-spec';

/**
 * quizCard.ts — 题面 JSON 围栏（```quiz-single 一族，C′）→ 题卡 DOM。
 *
 * 与其它图表同一管线：围栏语言 → 卡片，复用 diagram 块的只读预览区。区别在
 * 零外部依赖——纯 DOM + CSS，不进 loadRenderer，离线 e2e 与导出都安全。
 *
 * 题目语义与 md2slides 发布门共用 @wenlanstudio/quiz-spec：宽松 JSON、答案
 * 规则、选项前缀与教学元数据都从同一份 spec 来。结构坏掉或老师笔误时 throw，
 * diagramPreview 的 catch 接住，照 `< Invalid Diagram Code >` 的既有样式把
 * 原因亮给老师，不静默吞笔误。
 *
 * 答案/解析默认收起（秘密边界：教师版可见但要揭晓），「揭晓」按钮切换显示；
 * 点击按钮必须拦住冒泡——preview 的 click 语义是「展开 JSON 源码编辑」，
 * 揭晓不该把源码面板拽出来。
 *
 * 显示层与发布门共用同一套严格答案写法：single "A"–"F"、multi "AB"、judge
 * true/false、fill/essay 文本。这里负责「点亮正确项」，判分与入库以发布门为准。
 */

const QUIZ_CARD_TYPES: ReadonlySet<string> = new Set([
    'quiz-single',
    'quiz-multi',
    'quiz-fill',
    'quiz-essay',
]);

/** 题型 → i18n 键。 */
const TYPE_KEYS: Readonly<Record<string, string>> = {
    single: 'Single Choice',
    multi: 'Multiple Choice',
    judge: 'True or False',
    fill: 'Fill in the Blank',
    essay: 'Short Answer',
};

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
// spec 解析（显示级投影；唯一语义实现在 @wenlanstudio/quiz-spec）
// ---------------------------------------------------------------------------

/**
 * 显示层只把「老师一眼必须看见」的笔误升级成错误卡：
 * 结构坏、题型冲突、答案写法错、题型不该带 options。难度越界、缺答案、
 * kp 路径之类留给发布门，显示层照常出卡（学生版可不带答案）。
 */
function displayProblemMessage(problem: { code: string; message: string; field?: string }): string | null {
    if (problem.field === 'type')
        return problem.message;
    if (problem.field === 'options' && problem.code === 'QUIZ_JSON_FIELD')
        return problem.message;
    if (problem.field === 'answer' && problem.code === 'QUIZ_BAD_ANSWER') {
        if (problem.message.includes('judge'))
            return 'quiz card judge answer must be true or false';
        if (problem.message.includes('multi'))
            return 'quiz card multi answer must be an uppercase letter string like "AB"';
        return 'quiz card single answer must be one uppercase letter A-F';
    }
    return null;
}

function resolveQuizSpec(code: string, fenceType: string): IResolvedQuiz {
    const parsed = parseQuizSpec(code, fenceType);
    if (!parsed.ok) {
        if (parsed.code === 'QUIZ_JSON_UNREADABLE') {
            throw new Error(parsed.reason === 'object'
                ? 'quiz card body must be a JSON object'
                : `quiz card body is not valid JSON: ${parsed.message}`);
        }
        if (parsed.code === 'QUIZ_NO_STEM')
            throw new Error('quiz card is missing "stem"');
        if (parsed.code === 'QUIZ_NO_OPTIONS')
            throw new Error('quiz card is missing "options"');
        throw new Error(parsed.message);
    }
    for (const problem of parsed.problems) {
        const message = displayProblemMessage(problem);
        if (message)
            throw new Error(message);
    }

    const fields = parsed.fields;
    const answer = fields.answer;
    const correctIndexes = Array.isArray(answer)
        ? answer
        : typeof answer === 'number'
            ? [answer]
            : [];
    const isWritten = fields.kind === 'fill' || fields.kind === 'essay';
    return {
        kind: fields.kind,
        stem: fields.stem,
        options: fields.options.map(option => option.text),
        correctIndexes,
        answerText: isWritten && typeof answer === 'string' ? answer : null,
        explain: fields.explanation,
        difficulty: fields.difficulty,
        kps: fields.kp,
        point: typeof fields.point === 'number' && Number.isInteger(fields.point) && fields.point > 0
            ? fields.point
            : null,
        id: fields.id,
    };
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
        if (interaction.locked)
            card.classList.add('mu-quiz-locked');
        card.appendChild(buildInteractionArea(card, quiz, translate, interaction));
    }
    else {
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
        if (quiz.kind === 'fill')
            (input as HTMLInputElement).type = 'text';
        input.setAttribute('aria-label', translate('Your Answer'));
        input.placeholder = translate('Your Answer');
        input.disabled = locked;
        input.addEventListener('input', fireSelect);
        area.appendChild(input);
    }
    else {
        const list = card.querySelector('.mu-quiz-options');
        // 复用 buildBody 已渲染的选项 DOM，把它们变成可点（同一套 DOM，不写第二套）
        const options = list ?? document.createElement('div');
        options.classList.add('mu-quiz-interactive-options');
        options.querySelectorAll('.mu-quiz-option').forEach((el, index) => {
            const option = el as HTMLElement;
            if (selected.has(index))
                option.classList.add('mu-quiz-selected');
            option.setAttribute('role', quiz.kind === 'multi' ? 'checkbox' : 'radio');
            option.setAttribute('aria-checked', String(selected.has(index)));
            option.tabIndex = locked ? -1 : 0;
            const toggle = () => {
                if (locked)
                    return;
                if (quiz.kind === 'multi') {
                    if (selected.has(index)) {
                        selected.delete(index);
                    }
                    else {
                        selected.add(index);
                    }
                }
                else {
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
        if (!list)
            area.appendChild(options); // fill/essay 无选项列表时不会被调用
    }

    const submit = document.createElement('button');
    submit.type = 'button';
    submit.classList.add('mu-quiz-submit');
    submit.textContent = locked ? translate('Submitted') : translate('Submit Answer');
    submit.disabled = locked;
    submit.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (locked)
            return;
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
