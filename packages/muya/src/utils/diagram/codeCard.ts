/**
 * codeCard.ts — 片段作答块（```code-answer，ASSESSMENT-DELIVERY §2.3 code 卡）。
 *
 * 块体 = 首行指令 `%%id=锚点 lang=高亮语言%%`（可省 lang）+ 脚手架代码。
 * 脚手架是明面（非秘密）：学生本来就要改它，引擎 derive 学生版原样保留。
 *
 * 与 quizCard 同一 diagram 管线、同一交互注入（IRenderOptions.quizInteraction）：
 * 无注入 → 只读展示卡（教师版/导出）；有注入 → 可编辑代码区 + 复制/还原/提交。
 * 「还原」恢复脚手架原文（误改逃生门），「复制」拿脚手架去 IDEA/本地跑。
 * 编辑不上文档（考卷只读原则）：内容只进卡片状态 → 防抖上云草稿 → 提交判分。
 */

export function isCodeAnswerType(type: string): boolean {
    return type === 'code-answer';
}

export interface ICodeAnswerSpec {
    id: string | null;
    lang: string | null;
    scaffold: string;
}

/** 解析块体：首行 `%%key=value …%%` 指令行（可省）+ 代码正文。 */
export function parseCodeAnswer(code: string): ICodeAnswerSpec {
    const text = code.replace(/\r\n/g, '\n');
    const firstLineEnd = text.indexOf('\n');
    const firstLine = (firstLineEnd === -1 ? text : text.slice(0, firstLineEnd)).trim();
    const match = /^%%([^%]+)%%$/.exec(firstLine);
    if (!match) {
        return { id: null, lang: null, scaffold: text };
    }
    const params: Record<string, string> = {};
    for (const pair of match[1].split(/\s+/)) {
        const eq = pair.indexOf('=');
        if (eq > 0) params[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
    const scaffold = firstLineEnd === -1 ? '' : text.slice(firstLineEnd + 1);
    return {
        id: params.id ?? null,
        lang: params.lang ?? null,
        scaffold,
    };
}

/** 脚手架指令行（快插骨架用）：id 必带（判分锚点），lang 可选。 */
export function codeAnswerDirective(id: string, lang?: string): string {
    return lang ? `%%id=${id} lang=${lang}%%` : `%%id=${id}%%`;
}

/** 快插骨架（/code-answer 回车）：合法且可渲染。 */
export function codeAnswerSkeleton(): string {
    return `${codeAnswerDirective('CH3-EX1', 'java')}\npublic class Answer {\n    // 学生在此块内补全\n}\n`;
}

/**
 * 渲染 code 卡。interaction 存在 → 可编辑；否则只读展示。
 */
export function renderCodeAnswerCard(
    target: HTMLElement,
    code: string,
    translate: (key: string) => string = key => key,
    interaction?: import('./quizCard').IQuizInteractionOptions,
): void {
    const spec = parseCodeAnswer(code);
    target.innerHTML = '';

    const card = document.createElement('div');
    card.classList.add('mu-code-card');
    if (spec.lang) card.dataset.codeLang = spec.lang;
    if (interaction) {
        card.classList.add('mu-code-interactive');
        card.appendChild(buildInteractiveBody(spec, translate, interaction));
    } else {
        card.appendChild(buildReadonlyBody(spec));
    }
    target.appendChild(card);
}

function buildReadonlyBody(spec: ICodeAnswerSpec): HTMLElement {
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    if (spec.lang) code.classList.add(`language-${spec.lang}`);
    code.textContent = spec.scaffold;
    pre.appendChild(code);
    return pre;
}

function buildInteractiveBody(
    spec: ICodeAnswerSpec,
    translate: (key: string) => string,
    interaction: import('./quizCard').IQuizInteractionOptions,
): HTMLElement {
    const area = document.createElement('div');
    area.classList.add('mu-code-interaction');
    const locked = interaction.locked === true;

    const textarea = document.createElement('textarea');
    textarea.classList.add('mu-code-input');
    // 草稿恢复：按题锚点查（多题卷），回落全局 initialText，再回落脚手架原文
    const draft = spec.id ? interaction.draftOf?.(spec.id) : undefined;
    textarea.value = draft?.text ?? interaction.initialText ?? spec.scaffold;
    textarea.rows = Math.min(Math.max(spec.scaffold.split('\n').length + 2, 4), 24);
    textarea.spellcheck = false;
    textarea.setAttribute('aria-label', translate('Your Answer'));
    textarea.disabled = locked;
    area.appendChild(textarea);

    const payload = () => ({
        questionId: spec.id,
        kind: 'code' as const,
        selected: [],
        text: textarea.value,
    });
    // 编辑即防抖上云（host 侧 debounce）；这里只逐次上报事件
    textarea.addEventListener('input', () => interaction.onSelect?.(payload()));

    const toolbar = document.createElement('div');
    toolbar.classList.add('mu-code-toolbar');

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.classList.add('mu-code-tool');
    copy.textContent = translate('Copy Scaffold');
    copy.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void navigator.clipboard?.writeText(spec.scaffold).catch(() => { /* 剪贴板拒绝不阻塞 */ });
    });
    toolbar.appendChild(copy);

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.classList.add('mu-code-tool');
    reset.textContent = translate('Reset Scaffold');
    reset.disabled = locked;
    reset.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (locked) return;
        textarea.value = spec.scaffold; // 还原脚手架，只动作答区
        interaction.onSelect?.(payload());
    });
    toolbar.appendChild(reset);

    const submit = document.createElement('button');
    submit.type = 'button';
    submit.classList.add('mu-code-submit');
    submit.textContent = locked ? translate('Submitted') : translate('Submit Answer');
    submit.disabled = locked;
    submit.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (locked) return;
        interaction.onSubmit?.(payload());
    });
    toolbar.appendChild(submit);

    area.appendChild(toolbar);
    return area;
}
