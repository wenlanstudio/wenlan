// Built-in skeletons for the sidebar "New from template" action. Templates are
// plain Markdown strings with `{{filename}}` / `{{date}}` placeholders that the
// project store substitutes at creation time. Kept as renderer constants (not
// files under resources/) so v1 needs no extra IPC or asar unpacking.
//
// Front matter fields follow md2slides conventions (theme: lecture,
// headingDivider: 2 = `##` starts a new chapter) — verify against md2slides'
// USAGE.md when changing them, not from memory.

export type NewFileTemplateKind = 'deck' | 'quiz'

export const NEW_FILE_TEMPLATE_KINDS: readonly NewFileTemplateKind[] = ['deck', 'quiz']

const DECK_SKELETON = [
  '## 第一章 章节标题',
  '',
  '- 用 `##` 二级标题分章，引擎自动分页，不需要手写分页符',
  '- 表格、代码、列表装不下时自动续页（表头、行号、编号不断）',
  '- 表格、代码、列表、图片、公式是「核心」，优先保证完整不被拆开',
  '',
  '## 一页一个核心',
  '',
  '| 角色 | 说明 |',
  '| --- | --- |',
  '| 引导语 | 紧贴核心前的唯一段落 |',
  '| 核心 | 表格 / 代码 / 列表 / 图片 / 公式，一页最多 4 个 |',
  '| 结束语 | 紧贴核心后的唯一段落 |',
  ''
].join('\n')

const TEMPLATES: Record<NewFileTemplateKind, string> = {
  deck: [
    '---',
    'title: {{filename}}',
    'date: {{date}}',
    'theme: lecture',
    'headingDivider: 2',
    '---',
    '',
    '',
    DECK_SKELETON
  ].join('\n'),
  quiz: [
    '---',
    'title: {{filename}}',
    'date: {{date}}',
    'theme: lecture',
    'headingDivider: 2',
    '---',
    '',
    '',
    DECK_SKELETON,
    '',
    '## 课堂竞答示例',
    '',
    '```quiz-single',
    '{',
    '  "stem": "以下哪个是进程的基本状态？",',
    '  "options": ["运行", "就绪", "死亡", "超频"],',
    '  "answer": "A",',
    '  "limit": 30',
    '}',
    '```',
    '',
    '<!-- 规则（2026-11-30 起 JSON 题面围栏是题目唯一载体）：围栏语言即题型',
    '     （quiz-single / quiz-multi / quiz-fill / quiz-essay），字段全在块体 JSON：',
    '     stem 题干、options 选项（不带字母，显示字母按顺序生成）、answer 答案',
    '     （single 填字母或 0 基序号，multi 填字母串或下标数组，非 essay 必填），',
    '     explain 是解析（秘密，揭晓才下发）。配置好课堂竞答（classbuzz）后，',
    '     放映时点题干旁的「发放」即可抢答。 -->',
    ''
  ].join('\n')
}

export const isNewFileTemplateKind = (value: unknown): value is NewFileTemplateKind =>
  typeof value === 'string' && (NEW_FILE_TEMPLATE_KINDS as readonly string[]).includes(value)

// Substitute the placeholders. `filename` should be the base name WITHOUT the
// .md extension (it lands inside the front matter title).
export const renderNewFileTemplate = (kind: NewFileTemplateKind, filename: string): string =>
  TEMPLATES[kind]
    .replace(/\{\{filename\}\}/g, filename)
    .replace(/\{\{date\}\}/g, new Date().toISOString().slice(0, 10))
