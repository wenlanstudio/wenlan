import { describe, expect, it } from 'vitest'
import {
  VIRTUAL_EXAM_SCHEME,
  isExamUri,
  isVirtualDocument,
  makeExamUri,
  parseExamUri
} from '@shared/virtualDocument'

// 内存型考试卷合成 URI 与判定（ASSESSMENT-DELIVERY §4.3）：跨进程排除链的唯一语义来源。
describe('virtual exam document', () => {
  it('makes a scheme URI with encoded ids', () => {
    expect(makeExamUri(12, 34)).toBe(`${VIRTUAL_EXAM_SCHEME}12/34`)
    expect(makeExamUri('a/b', 'c d')).toBe(`${VIRTUAL_EXAM_SCHEME}a%2Fb/c%20d`)
  })

  it('recognises exam URIs and rejects disk paths', () => {
    expect(isExamUri(makeExamUri(1, 2))).toBe(true)
    expect(isExamUri('C:\\md\\exam.md')).toBe(false)
    expect(isExamUri('/home/user/exam.md')).toBe(false)
    expect(isExamUri(null)).toBe(false)
  })

  it('parses the URI back, rejecting malformed forms', () => {
    expect(parseExamUri(makeExamUri('s1', 'm2'))).toEqual({ sessionId: 's1', materialId: 'm2' })
    expect(parseExamUri(makeExamUri('a/b', 'c d'))).toEqual({ sessionId: 'a/b', materialId: 'c d' })
    expect(parseExamUri(`${VIRTUAL_EXAM_SCHEME}only-session`)).toBeNull()
    expect(parseExamUri(`${VIRTUAL_EXAM_SCHEME}sess/`)).toBeNull()
    expect(parseExamUri('/disk/path')).toBeNull()
  })

  it('treats virtual flag or exam URI as virtual (single source of truth)', () => {
    expect(isVirtualDocument({ pathname: '/disk/a.md' })).toBe(false)
    expect(isVirtualDocument({ pathname: '', virtual: true })).toBe(true)
    expect(isVirtualDocument({ pathname: makeExamUri(1, 2) })).toBe(true)
    expect(isVirtualDocument(null)).toBe(false)
    expect(isVirtualDocument(undefined)).toBe(false)
  })
})
