import { describe, expect, it } from 'vitest'
import { isCloudTab, isVirtualDocument } from '@shared/virtualDocument'

// 内存型文档判定（云端文档 cloud-docs-local §4）：跨进程磁盘短路链的唯一语义来源。
describe('virtual document', () => {
  it('只有显式 virtual 标记才算内存型文档', () => {
    expect(isVirtualDocument({ pathname: '/disk/a.md' })).toBe(false)
    expect(isVirtualDocument({ virtual: false })).toBe(false)
    expect(isVirtualDocument({ pathname: '', virtual: true })).toBe(true)
    expect(isVirtualDocument(null)).toBe(false)
    expect(isVirtualDocument(undefined)).toBe(false)
  })

  it('云端 tab 以非空 cloudId 识别', () => {
    expect(isCloudTab({ cloudId: 'c1' })).toBe(true)
    expect(isCloudTab({ cloudId: '' })).toBe(false)
    expect(isCloudTab({})).toBe(false)
    expect(isCloudTab(null)).toBe(false)
  })
})
