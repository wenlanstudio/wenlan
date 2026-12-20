export type QuizKind = "single" | "multi" | "judge" | "fill" | "essay"
export type QuizStorageType = "single" | "multi" | "fill" | "essay"
export type QuizAnswer = number | number[] | string | null

export interface QuizOption {
  text: string
  letter: string | null
}

export interface QuizSpecProblem {
  code: string
  message: string
  field?: "fence" | "type" | "stem" | "options" | "answer" | "difficulty" | "kp" | "explain"
}

export interface QuizSpecFields {
  id: string | null
  type: QuizStorageType
  kind: QuizKind
  isJudge: boolean
  stem: string
  options: QuizOption[]
  answer: QuizAnswer
  point: unknown
  limit: unknown
  min: unknown
  max: unknown
  shuffle: string
  difficulty: number | null
  kp: string[]
  explanation: string | null
}

export type ParseQuizSpecResult =
  | { ok: false; code: string; message: string; field?: string; reason?: "syntax" | "object" }
  | { ok: true; fields: QuizSpecFields; spec: QuizSpecFields; problems: QuizSpecProblem[] }

export const FENCE_DEFAULT_TYPE: Readonly<Record<string, QuizStorageType>>
export const QUIZ_JSON_FENCE_TYPE: Readonly<Record<string, QuizStorageType>>

export function relaxJson(src: string): string
export function stripAssignment(src: string): string
export function parseJsonBlock<T = Record<string, unknown>>(code: string): T
export function stripOptionPrefix(text: string): QuizOption
export function normalizeJsonAnswer(value: unknown, type?: string | null): QuizAnswer
export function jsonAnswerHint(type: string): string
export function normalizeDifficulty(value: unknown): number | null
export function parseQuizSpec(bodyText: string, fenceVerb: string): ParseQuizSpecResult
