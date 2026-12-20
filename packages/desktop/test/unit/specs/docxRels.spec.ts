import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import zlib from 'zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { normalizeDocxRels, readZipMember } from 'main_renderer/utils/docxRels'

// ---- 合成 zip 构造：与 pandoc 产物同构（DEFLATE 条目 + 中央目录），足以驱动
// ---- normalizeDocxRels 的解析/重排全链，不需要二进制 fixture。
const crc32 = (buf: Buffer): number => {
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

interface Member {
  name: string
  data: Buffer
}

const buildZip = (members: Member[]): Buffer => {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const m of members) {
    const compressed = zlib.deflateRawSync(m.data)
    const nameBuf = Buffer.from(m.name, 'utf8')
    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034b50, 0)
    lfh.writeUInt16LE(20, 4)
    lfh.writeUInt16LE(0, 6)
    lfh.writeUInt16LE(8, 8)
    lfh.writeUInt32LE(crc32(m.data), 14)
    lfh.writeUInt32LE(compressed.length, 18)
    lfh.writeUInt32LE(m.data.length, 22)
    lfh.writeUInt16LE(nameBuf.length, 26)
    parts.push(lfh, nameBuf, compressed)

    const cdh = Buffer.alloc(46)
    cdh.writeUInt32LE(0x02014b50, 0)
    cdh.writeUInt16LE(20, 4)
    cdh.writeUInt16LE(20, 6)
    cdh.writeUInt16LE(8, 10)
    cdh.writeUInt32LE(crc32(m.data), 16)
    cdh.writeUInt32LE(compressed.length, 20)
    cdh.writeUInt32LE(m.data.length, 24)
    cdh.writeUInt16LE(nameBuf.length, 28)
    cdh.writeUInt32LE(offset, 42)
    central.push(cdh, nameBuf)
    offset += 30 + nameBuf.length + compressed.length
  }
  const cdStart = offset
  const centralBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(members.length, 8)
  eocd.writeUInt16LE(members.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(cdStart, 16)
  return Buffer.concat([...parts, centralBuf, eocd])
}

const BROKEN_RELS =
  '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="document.xml"/>' +
  '<ns0:Relationship Id="rIdHdr1" Target="header1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" />' +
  '</Relationships>'

describe('docx rels 规范化（pandoc ns0 前缀缺陷）', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'wenlan-docx-rels-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('剥掉未声明的 ns0: 前缀，其余成员字节不动', async() => {
    const documentXml = Buffer.from('<w:document>正文</w:document>', 'utf8')
    const media = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03, 0x04])
    const file = path.join(dir, 'out.docx')
    writeFileSync(file, buildZip([
      { name: 'word/document.xml', data: documentXml },
      { name: 'word/_rels/document.xml.rels', data: Buffer.from(BROKEN_RELS, 'utf8') },
      { name: 'word/media/rId9.png', data: media }
    ]))

    expect(await normalizeDocxRels(file)).toBe('patched')

    const fixed = readFileSync(file)
    expect(readZipMember(fixed, 'word/_rels/document.xml.rels')!.toString('utf8'))
      .not.toContain('<ns0:')
    expect(readZipMember(fixed, 'word/_rels/document.xml.rels')!.toString('utf8'))
      .toContain('<Relationship Id="rIdHdr1"')
    expect(readZipMember(fixed, 'word/document.xml')!).toEqual(documentXml)
    expect(readZipMember(fixed, 'word/media/rId9.png')!).toEqual(media)
  })

  it('zip 里没有 ns0 时不动文件', async() => {
    const clean = buildZip([
      { name: 'word/_rels/document.xml.rels', data: Buffer.from(BROKEN_RELS.replaceAll('ns0:', ''), 'utf8') }
    ])
    const file = path.join(dir, 'clean.docx')
    writeFileSync(file, clean)
    expect(await normalizeDocxRels(file)).toBe('clean')
    expect(readFileSync(file)).toEqual(clean)
  })

  it('无法解析的包原样跳过', async() => {
    const file = path.join(dir, 'broken.docx')
    writeFileSync(file, Buffer.from('not a zip at all'))
    expect(await normalizeDocxRels(file)).toBe('skipped')
    expect(readFileSync(file)).toEqual(Buffer.from('not a zip at all'))
  })

  it('修补结果幂等：再跑一遍是 clean', async() => {
    const file = path.join(dir, 'twice.docx')
    writeFileSync(file, buildZip([
      { name: 'word/_rels/document.xml.rels', data: Buffer.from(BROKEN_RELS, 'utf8') }
    ]))
    expect(await normalizeDocxRels(file)).toBe('patched')
    const once = readFileSync(file)
    expect(await normalizeDocxRels(file)).toBe('clean')
    expect(readFileSync(file)).toEqual(once)
  })
})
