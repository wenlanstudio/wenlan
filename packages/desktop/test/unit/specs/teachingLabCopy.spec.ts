import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { beforeEach, describe, expect, it } from 'vitest'

import { putLabCopy, sanitizeSegment, shouldKeepCopy } from '../../../src/main/teaching/labCopy'

/**
 * 课程文档副本落盘的护栏（main/teaching/labCopy.ts）：
 *
 * 发布定格下本地副本是「笔记面」——学生批注写进文件。这里钉住最容易翻车的
 * 两件事：① 同 releaseId 重开必须保留学生已批注的本地文件；② courseKey/文件名
 * 清洗后不存在路径逃逸。
 */

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'lab-copy-'))
})

const docFile = (name = '讲义.md'): string => path.join(root, 'BD101', 'doc', name)

describe('sanitizeSegment', () => {
  it('剥离路径分隔符与 Windows 保留字符', () => {
    expect(sanitizeSegment('BD101')).toBe('BD101')
    expect(sanitizeSegment('第3章 MapReduce')).toBe('第3章 MapReduce')
    expect(sanitizeSegment('a/b\\c:d*e?"f"|g')).toBe('abcdefg')
  })

  it('空串与纯点 throws', () => {
    expect(() => sanitizeSegment('')).toThrow()
    expect(() => sanitizeSegment('..')).toThrow()
    expect(() => sanitizeSegment('///')).toThrow()
  })
})

describe('shouldKeepCopy', () => {
  it('同 releaseId 且文件在 → 保留；换 releaseId → 重写', () => {
    const sidecar = { '讲义.md': { releaseId: 7, savedAt: '' } }
    expect(shouldKeepCopy(sidecar, '讲义.md', 7, true)).toBe(true)
    expect(shouldKeepCopy(sidecar, '讲义.md', 8, true)).toBe(false)
    expect(shouldKeepCopy(sidecar, '讲义.md', 7, false)).toBe(false)
    expect(shouldKeepCopy({}, '讲义.md', 7, true)).toBe(false)
  })
})

describe('putLabCopy', () => {
  it('落盘 + sidecar 登记；同 releaseId 重开保留学生笔记', () => {
    const first = putLabCopy(root, {
      courseKey: 'BD101',
      fileName: '讲义.md',
      content: '# 服务端版',
      releaseId: 7
    })
    expect(first.kept).toBe(false)
    expect(readFileSync(docFile(), 'utf8')).toBe('# 服务端版')
    expect(existsSync(path.join(root, 'BD101', 'doc', '.wenlan-copies.json'))).toBe(true)

    // 学生在本地副本上加了笔记
    writeFileSync(docFile(), '# 服务端版 + 学生笔记', 'utf8')
    const again = putLabCopy(root, {
      courseKey: 'BD101',
      fileName: '讲义.md',
      content: '# 服务端版',
      releaseId: 7
    })
    expect(again.kept).toBe(true)
    expect(again.docPath).toBe(docFile())
    expect(readFileSync(docFile(), 'utf8')).toBe('# 服务端版 + 学生笔记')
  })

  it('换 releaseId（教师发新版本）→ 整篇重写', () => {
    putLabCopy(root, { courseKey: 'BD101', fileName: '讲义.md', content: 'v1', releaseId: 7 })
    const next = putLabCopy(root, { courseKey: 'BD101', fileName: '讲义.md', content: 'v2', releaseId: 8 })
    expect(next.kept).toBe(false)
    expect(readFileSync(docFile(), 'utf8')).toBe('v2')
  })

  it('force（还原）→ 无视保留判定强制重写', () => {
    putLabCopy(root, { courseKey: 'BD101', fileName: '讲义.md', content: 'v1', releaseId: 7 })
    writeFileSync(docFile(), '学生改过', 'utf8')
    const restored = putLabCopy(root, {
      courseKey: 'BD101',
      fileName: '讲义.md',
      content: 'v1',
      releaseId: 7,
      force: true
    })
    expect(restored.kept).toBe(false)
    expect(readFileSync(docFile(), 'utf8')).toBe('v1')
  })

  it('非 .md 文件名与非法 releaseId 拒绝', () => {
    expect(() =>
      putLabCopy(root, { courseKey: 'BD101', fileName: '讲义.txt', content: 'x', releaseId: 7 })
    ).toThrow()
    expect(() =>
      putLabCopy(root, { courseKey: 'BD101', fileName: '讲义.md', content: 'x', releaseId: 0 })
    ).toThrow()
  })

  it('courseKey 清洗：带分隔符的课程目录也逃不出 root', () => {
    const put = putLabCopy(root, {
      courseKey: 'a/b\\c',
      fileName: 'x.md',
      content: 'x',
      releaseId: 1
    })
    expect(put.docPath.startsWith(path.normalize(root + path.sep))).toBe(true)
    expect(put.docPath).toContain('abc')
    rmSync(put.docPath, { force: true })
  })

  it('重下确认：confirmOverwrite 遇覆盖先报 conflict 不写盘，force 后才重写', () => {
    putLabCopy(root, { courseKey: 'BD101', fileName: '讲义.md', content: '本地版', releaseId: 7 })
    // 换版本重下、要求确认：返回 conflict，本地内容不动
    const probe = putLabCopy(root, {
      courseKey: 'BD101', fileName: '讲义.md', content: '服务端新版', releaseId: 8,
      confirmOverwrite: true
    })
    expect(probe.conflict).toBe(true)
    expect(readFileSync(docFile(), 'utf8')).toBe('本地版')
    // 用户取消场景：同一 releaseId 重开仍保留本地（kept）
    const kept = putLabCopy(root, {
      courseKey: 'BD101', fileName: '讲义.md', content: '服务端新版', releaseId: 7,
      confirmOverwrite: true
    })
    expect(kept.kept).toBe(true)
    expect(kept.conflict).toBe(false)
    expect(readFileSync(docFile(), 'utf8')).toBe('本地版')
    // 用户确认覆盖：force 重写
    const forced = putLabCopy(root, {
      courseKey: 'BD101', fileName: '讲义.md', content: '服务端新版', releaseId: 8, force: true
    })
    expect(forced.conflict).toBe(false)
    expect(readFileSync(docFile(), 'utf8')).toBe('服务端新版')
  })
})
