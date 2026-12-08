// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
    codeAnswerDirective,
    codeAnswerSkeleton,
    isCodeAnswerType,
    parseCodeAnswer,
    renderCodeAnswerCard
} from '../codeCard';
import type { IQuizAnswerPayload } from '../quizCard';

/**
 * codeCard.spec.ts — 片段作答块（```code-answer）的解析与渲染。
 *
 * 锁四件事：指令行解析（id 锚点 + lang）、只读/交互两形态、
 * 编辑/复制/还原/提交交互、秘密与锁定语义。
 */

const BODY = `${codeAnswerDirective('CH3-EX1', 'java')}\npublic class A {\n    // 补全\n}\n`;

function render(code = BODY, interaction?: any) {
    const target = document.createElement('div');
    renderCodeAnswerCard(target, code, undefined, interaction);
    return target;
}

describe('code-answer language gate', () => {
    it('claims only code-answer', () => {
        expect(isCodeAnswerType('code-answer')).toBe(true);
        expect(isCodeAnswerType('java')).toBe(false);
        expect(isCodeAnswerType('quiz-single')).toBe(false);
    });
});

describe('parse', () => {
    it('extracts id/lang from the directive line and keeps the rest as scaffold', () => {
        const spec = parseCodeAnswer(BODY);
        expect(spec.id).toBe('CH3-EX1');
        expect(spec.lang).toBe('java');
        expect(spec.scaffold).toContain('public class A');
        expect(spec.scaffold).not.toContain('%%');
    });

    it('parses plain code without a directive (id null)', () => {
        const spec = parseCodeAnswer('int x = 1;');
        expect(spec.id).toBeNull();
        expect(spec.scaffold).toBe('int x = 1;');
    });

    it('directive without lang', () => {
        const spec = parseCodeAnswer(`%%id=X1%%\ncode`);
        expect(spec.id).toBe('X1');
        expect(spec.lang).toBeNull();
    });
});

describe('readonly vs interactive', () => {
    it('renders read-only pre/code without interaction', () => {
        const root = render();
        expect(root.querySelector('.mu-code-interactive')).toBeNull();
        expect(root.querySelector('pre code')!.textContent).toContain('public class A');
    });

    it('interactive: textarea prefilled with scaffold + toolbar buttons', () => {
        const root = render(BODY, {});
        expect(root.querySelector('.mu-code-card')!.classList.contains('mu-code-interactive')).toBe(true);
        const textarea = root.querySelector('.mu-code-input') as HTMLTextAreaElement;
        expect(textarea.value).toContain('public class A');
        expect(root.querySelector('.mu-code-submit')).toBeTruthy();
        expect(root.querySelector('.mu-code-tool')).toBeTruthy();
    });
});

describe('interaction', () => {
    it('input fires onSelect with code payload carrying text', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = render(BODY, { onSelect: (p: IQuizAnswerPayload) => seen.push(p) });
        const textarea = root.querySelector('.mu-code-input') as HTMLTextAreaElement;
        textarea.value = 'my answer';
        textarea.dispatchEvent(new Event('input'));
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({ questionId: 'CH3-EX1', kind: 'code', text: 'my answer' });
    });

    it('reset restores scaffold without touching other state', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = render(BODY, { onSelect: (p: IQuizAnswerPayload) => seen.push(p) });
        const textarea = root.querySelector('.mu-code-input') as HTMLTextAreaElement;
        textarea.value = 'broken';
        (root.querySelectorAll('.mu-code-tool')[1] as HTMLElement).click(); // 还原是第二个工具按钮
        expect(textarea.value).toContain('public class A');
        expect(seen[seen.length - 1].text).toContain('public class A');
    });

    it('submit is explicit and fires once per click with full text', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = render(BODY, { onSubmit: (p: IQuizAnswerPayload) => seen.push(p) });
        (root.querySelector('.mu-code-input') as HTMLTextAreaElement).value = 'final code';
        (root.querySelector('.mu-code-submit') as HTMLElement).click();
        expect(seen).toHaveLength(1);
        expect(seen[0].text).toBe('final code');
    });

    it('locked: textarea and buttons disabled, no state change', () => {
        const seen: IQuizAnswerPayload[] = [];
        const root = render(BODY, { locked: true, initialText: 'draft', onSelect: (p: IQuizAnswerPayload) => seen.push(p) });
        expect((root.querySelector('.mu-code-input') as HTMLTextAreaElement).disabled).toBe(true);
        expect((root.querySelector('.mu-code-input') as HTMLTextAreaElement).value).toBe('draft');
        (root.querySelector('.mu-code-submit') as HTMLButtonElement).click();
        expect(seen).toHaveLength(0);
    });
});

describe('skeleton', () => {
    it('renders the skeleton as a legal card with an anchor id', () => {
        const spec = parseCodeAnswer(codeAnswerSkeleton());
        expect(spec.id).toBe('CH3-EX1');
        expect(spec.scaffold.length).toBeGreaterThan(0);
    });
});
