// @vitest-environment happy-dom
import type { IQuizAnswerPayload, IQuizInteractionOptions } from '../quizCard';
import { describe, expect, it } from 'vitest';
import { isQuizCardType, quizSkeletonText, renderQuizCard } from '../quizCard';

/**
 * quizCard.spec.ts — 题面 JSON 围栏（C′）的题卡渲染。
 *
 * 锁四件事：语言判定、四形态 DOM、judge 糖与揭晓交互、坏结构必须 throw
 * （错误卡是老师发现笔误的唯一通道，静默渲染空卡比报错更糟）。
 */

const SINGLE = JSON.stringify({
    id: 'CH2-001',
    stem: '不启动任何守护进程的是哪一种？',
    options: ['单机模式', '伪分布式', '完全分布式'],
    answer: 'A',
    point: 2,
    difficulty: 2,
    kp: ['部署模式'],
    explain: '单机模式无守护进程。',
});

function render(code: string, fenceType = 'quiz-single') {
    const target = document.createElement('div');
    renderQuizCard(target, code, fenceType);
    return target;
}

describe('quiz card language gate', () => {
    it('claims the four quiz-* languages and nothing else', () => {
        for (const type of ['quiz-single', 'quiz-multi', 'quiz-fill', 'quiz-essay']) {
            expect(isQuizCardType(type)).toBe(true);
        }
        for (const type of ['quiz', 'mermaid', 'json', '']) {
            expect(isQuizCardType(type)).toBe(false);
        }
    });
});

describe('quiz card rendering', () => {
    it('renders a single-choice card: head chips, letters, stem', () => {
        const root = render(SINGLE);
        const card = root.querySelector('.mu-quiz-card')!;
        expect(card.classList.contains('mu-quiz-single')).toBe(true);

        const badge = root.querySelector('.mu-quiz-badge')!;
        expect(badge.textContent).toBe('Single Choice');
        const chips = [...root.querySelectorAll('.mu-quiz-chip')].map(c => c.textContent);
        expect(chips).toEqual(['★★', '部署模式']);
        expect(root.querySelector('.mu-quiz-point')!.textContent).toContain('2');
        expect(root.querySelector('.mu-quiz-id')!.textContent).toBe('CH2-001');

        const letters = [...root.querySelectorAll('.mu-quiz-letter')].map(l => l.textContent);
        expect(letters).toEqual(['A', 'B', 'C']);
        expect(root.querySelector('.mu-quiz-stem')!.textContent).toContain('不启动任何守护进程');
    });

    it('multi uses checkbox markers; fill/essay have no option list', () => {
        const multi = render(JSON.stringify({
            stem: '多选',
            options: ['甲', '乙', '丙'],
            answer: 'AC',
        }), 'quiz-multi');
        expect(multi.querySelector('.mu-quiz-card')!.classList.contains('mu-quiz-multi')).toBe(true);
        expect(multi.querySelectorAll('.mu-quiz-marker').length).toBe(3);

        for (const fenceType of ['quiz-fill', 'quiz-essay']) {
            const root = render(JSON.stringify({ stem: '题干', answer: '文本' }), fenceType);
            expect(root.querySelectorAll('.mu-quiz-options').length).toBe(0);
        }
    });

    it('strips hand-typed option prefixes through the shared spec', () => {
        const root = render(JSON.stringify({
            stem: '共享 spec 归一选项',
            options: ['A. 单机模式', '(B) 伪分布式'],
            answer: 'A',
        }));
        const texts = [...root.querySelectorAll('.mu-quiz-text')].map(t => t.textContent);
        expect(texts).toEqual(['单机模式', '伪分布式']);
    });

    it('judge sugar: quiz-single + type=judge renders 正确/错误 with ✓/✗', () => {
        const root = render(JSON.stringify({
            type: 'judge',
            stem: '单机模式需要 SSH 免密。',
            answer: false,
        }));
        const card = root.querySelector('.mu-quiz-card')!;
        expect(card.classList.contains('mu-quiz-judge')).toBe(true);
        const letters = [...root.querySelectorAll('.mu-quiz-letter')].map(l => l.textContent);
        expect(letters).toEqual(['✓', '✗']);
        const texts = [...root.querySelectorAll('.mu-quiz-text')].map(t => t.textContent);
        expect(texts).toEqual(['正确', '错误']);
    });

    it('judge/fill/essay do not take options (same rule as the publish gate)', () => {
        expect(() => render(JSON.stringify({
            type: 'judge',
            stem: '题干',
            options: ['甲', '乙'],
            answer: true,
        }))).toThrow(/options/);
        expect(() => render(JSON.stringify({
            stem: '题干',
            options: ['甲'],
            answer: '答',
        }), 'quiz-essay')).toThrow(/options/);
    });

    it('type conflicts with the fence language throw', () => {
        expect(() => render(JSON.stringify({
            type: 'multi',
            stem: '题干',
            options: ['甲', '乙', '丙'],
            answer: 'A',
        }), 'quiz-single')).toThrow();
    });

    it('answer text goes to the answer line for fill/essay', () => {
        const root = render(JSON.stringify({
            stem: '查看进程的命令是 ______。',
            answer: 'jps',
        }), 'quiz-fill');
        expect(root.querySelector('.mu-quiz-answer-line')!.textContent).toContain('jps');
        expect(root.querySelector('.mu-quiz-answer')!.classList.toString()).not.toContain('hidden');
    });

    it('difficulty renders as ★ stars; out-of-range values show no badge', () => {
        const three = render(JSON.stringify({ stem: '题干', options: ['甲', '乙'], answer: 'A', difficulty: 3 }));
        expect(three.querySelector('.mu-quiz-difficulty')!.textContent).toBe('★★★');
        const six = render(JSON.stringify({ stem: '题干', options: ['甲', '乙'], answer: 'A', difficulty: 6 }));
        expect(six.querySelector('.mu-quiz-difficulty')).toBeNull();
        const word = render(JSON.stringify({ stem: '题干', options: ['甲', '乙'], answer: 'A', difficulty: 'hard' }));
        expect(word.querySelector('.mu-quiz-difficulty')).toBeNull();
    });
});

describe('reveal interaction', () => {
    it('answer area is gated until revealed; the button toggles it', () => {
        const root = render(SINGLE);
        const card = root.querySelector('.mu-quiz-card')!;
        expect(card.classList.contains('mu-quiz-revealed')).toBe(false);
        expect(card.querySelector('.mu-quiz-correct')).toBeTruthy(); // DOM 在，CSS 门关着

        const button = root.querySelector('.mu-quiz-reveal') as HTMLButtonElement;
        button.click();
        expect(card.classList.contains('mu-quiz-revealed')).toBe(true);
        expect(button.textContent).toBe('Hide Answer');
        expect(root.querySelector('.mu-quiz-answer-line')!.textContent).toContain('A');
        expect(root.querySelector('.mu-quiz-explain')!.textContent).toContain('单机模式无守护进程');

        button.click();
        expect(card.classList.contains('mu-quiz-revealed')).toBe(false);
        expect(button.textContent).toBe('Reveal Answer');
    });

    it('the reveal button stops propagation (preview click would open the JSON source)', () => {
        const root = render(SINGLE);
        let bubbled = false;
        root.addEventListener('click', () => {
            bubbled = true;
        });
        const button = root.querySelector('.mu-quiz-reveal') as HTMLButtonElement;
        button.click();
        expect(bubbled).toBe(false);
    });

    it('labels go through the translate hook', () => {
        const target = document.createElement('div');
        renderQuizCard(target, SINGLE, 'quiz-single', key => (key === 'Reveal Answer' ? '揭晓答案' : key));
        expect((target.querySelector('.mu-quiz-reveal') as HTMLButtonElement).textContent).toBe('揭晓答案');
    });
});

describe('insert skeleton (C′)', () => {
    it('every quiz-* language gets a legal, renderable skeleton', () => {
        for (const type of ['quiz-single', 'quiz-multi', 'quiz-fill', 'quiz-essay']) {
            const spec = JSON.parse(quizSkeletonText(type));
            expect(typeof spec.stem).toBe('string');
            if (type === 'quiz-multi')
                expect(spec.options.length).toBeGreaterThanOrEqual(3);
            else if (type === 'quiz-single')
                expect(spec.options.length).toBeGreaterThanOrEqual(2);
            expect(spec.answer !== undefined).toBe(true);
            // 骨架必须过自己的渲染（合法到能立即成卡）
            const root = render(quizSkeletonText(type), type);
            expect(root.querySelector('.mu-quiz-card')).toBeTruthy();
        }
    });
    it('single skeleton carries four options and answer A', () => {
        const spec = JSON.parse(quizSkeletonText('quiz-single'));
        expect(spec.options).toEqual(['选项一', '选项二', '选项三', '选项四']);
        expect(spec.answer).toBe('A');
    });
    it('fill skeleton keeps the ______ blank in its stem', () => {
        expect(JSON.parse(quizSkeletonText('quiz-fill')).stem).toContain('______');
    });
});

describe('bad structures must throw', () => {
    it('unparseable JSON', () => {
        expect(() => render('这不是 JSON')).toThrow(/not valid JSON/);
    });

    it('non-object body', () => {
        expect(() => render('[1, 2]')).toThrow(/JSON object/);
    });

    it('missing stem', () => {
        expect(() => render(JSON.stringify({ options: ['甲', '乙'], answer: 'A' }))).toThrow(/stem/);
    });

    it('single/multi without options', () => {
        expect(() => render(JSON.stringify({ stem: '题干', answer: 'A' }))).toThrow(/options/);
    });

    it('relaxed JSON still renders (same leniency as the publish gate)', () => {
        const relaxed = '{ stem: \'题干\', options: [\'甲\', \'乙\',], answer: \'A\' }';
        expect(render(relaxed).querySelector('.mu-quiz-stem')!.textContent).toBe('题干');
    });

    it('answer writing is strict: no numbers, lowercase arrays or true/false sugar', () => {
        expect(() => render(JSON.stringify({ stem: '题干', options: ['甲', '乙'], answer: 0 })))
            .toThrow(/A-F/);
        expect(() => render(JSON.stringify({ stem: '题干', options: ['甲', '乙'], answer: 'a' })))
            .toThrow(/A-F/);
        expect(() => render(JSON.stringify({ stem: '题干', options: ['甲', '乙', '丙'], answer: [0, 2] }), 'quiz-multi'))
            .toThrow(/letter string/);
        expect(() => render(JSON.stringify({ type: 'judge', stem: '题干', answer: 'T' })))
            .toThrow(/true or false/);
    });
});

describe('exam interaction skin (ASSESSMENT-DELIVERY §五)', () => {
    const WITH_ANSWER = JSON.stringify({
        id: 'EX-1',
        stem: '选一个',
        options: ['甲', '乙', '丙'],
        answer: 'B',
        explain: '秘密解析',
    });

    function renderInteractive(code = WITH_ANSWER, type = 'quiz-single', opts: IQuizInteractionOptions = {}) {
        const target = document.createElement('div');
        renderQuizCard(target, code, type, undefined, opts);
        return target;
    }

    it('never renders the secret area or reveal button in interaction mode', () => {
        const root = renderInteractive();
        expect(root.querySelector('.mu-quiz-answer')).toBeNull();
        expect(root.querySelector('.mu-quiz-explain')).toBeNull();
        expect(root.querySelector('.mu-quiz-reveal')).toBeNull();
        expect(root.querySelector('.mu-quiz-card')!.classList.contains('mu-quiz-interactive')).toBe(true);
    });

    it('single choice is mutually exclusive and fires onSelect', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = renderInteractive(WITH_ANSWER, 'quiz-single', {
            onSelect: (p: IQuizAnswerPayload) => seen.push(p),
        });
        const options = root.querySelectorAll('.mu-quiz-option');
        (options[0] as HTMLElement).click();
        (options[2] as HTMLElement).click();
        expect(root.querySelectorAll('.mu-quiz-selected')).toHaveLength(1);
        expect(options[2].classList.contains('mu-quiz-selected')).toBe(true);
        expect(seen).toHaveLength(2);
        expect(seen[1].selected).toEqual([2]);
        expect(seen[1].questionId).toBe('EX-1');
    });

    it('multi choice toggles independently', () => {
        const root = renderInteractive(JSON.stringify({
            stem: '选多个',
            options: ['甲', '乙', '丙'],
            answer: 'AC',
        }), 'quiz-multi');
        const options = root.querySelectorAll('.mu-quiz-option');
        (options[0] as HTMLElement).click();
        (options[1] as HTMLElement).click();
        expect(root.querySelectorAll('.mu-quiz-selected')).toHaveLength(2);
        (options[0] as HTMLElement).click();
        expect(root.querySelectorAll('.mu-quiz-selected')).toHaveLength(1);
    });

    it('submit is explicit and carries the current selection', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = renderInteractive(WITH_ANSWER, 'quiz-single', {
            onSubmit: (p: IQuizAnswerPayload) => seen.push(p),
        });
        (root.querySelector('.mu-quiz-option') as HTMLElement).click();
        expect(seen).toHaveLength(0); // 选中 ≠ 提交
        (root.querySelector('.mu-quiz-submit') as HTMLElement).click();
        expect(seen).toHaveLength(1);
        expect(seen[0].selected).toEqual([0]);
    });

    it('restores draft selection and locks submitted cards', () => {
        const root = renderInteractive(WITH_ANSWER, 'quiz-single', {
            initialSelected: [1],
            locked: true,
        });
        expect(root.querySelectorAll('.mu-quiz-option')[1].classList.contains('mu-quiz-selected')).toBe(true);
        expect(root.querySelector('.mu-quiz-card')!.classList.contains('mu-quiz-locked')).toBe(true);
        (root.querySelector('.mu-quiz-option') as HTMLElement).click();
        expect(root.querySelectorAll('.mu-quiz-option')[1].classList.contains('mu-quiz-selected')).toBe(true);
        expect((root.querySelector('.mu-quiz-submit') as HTMLButtonElement).disabled).toBe(true);
    });

    it('fill cards collect typed text through the same payload', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = renderInteractive(JSON.stringify({ stem: '填空', answer: '秘密' }), 'quiz-fill', { onSelect: (p: IQuizAnswerPayload) => seen.push(p) });
        const input = root.querySelector('.mu-quiz-input') as HTMLInputElement;
        input.value = '我的作答';
        input.dispatchEvent(new Event('input'));
        expect(seen[0].text).toBe('我的作答');
        (root.querySelector('.mu-quiz-submit') as HTMLElement).click();
        expect(root.querySelector('.mu-quiz-answer')).toBeNull();
    });
});
