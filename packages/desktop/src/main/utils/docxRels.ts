/**
 * docx 包内 `.rels` 规范化——修 pandoc 3.8.x 的 rels 序列化缺陷。
 *
 * pandoc 把 reference.docx 带来的 header/footer 关系条目写成
 * `<ns0:Relationship …>`：`ns0` 前缀从未声明，这不是合法 XML。Word 打开时把
 * 整个包判为损坏，「打开并修复」之后排在坏条目之后的图片关系被丢弃，正文里
 * 只剩空框（文字与表格不受影响）。声明了 `format` 的文档会跑 finish_docx.py
 * 重写 rels，所以论文模板不受影响；普通文档（讲义等）没有 format，导出即触雷。
 *
 * 这里在 pandoc 写出 docx 后统一把前缀剥掉（根元素已声明默认命名空间，剥前缀
 * 即合法），与 preset 无关。zip 条目全部 DEFLATE 存储，改内容就得整包重排——
 * 用 Node 自带 zlib 完成，不引第三方依赖。任何解析异常都原样跳过并告警，绝不
 * 让修复本身弄坏一次本来能用的导出。
 */
import fs from 'fs'
import zlib from 'zlib'
import log from 'electron-log'

const EOCD_SIG = 0x06054b50
const CDH_SIG = 0x02014b50
const LFH_SIG = 0x04034b50

interface ZipEntry {
  name: string
  flags: number
  method: number
  modTime: number
  modDate: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  versionMadeBy: number
  versionNeeded: number
  externalAttrs: number
  localHeaderOffset: number
  /** 原始压缩字节；被修补的条目会被替换成重新压缩的结果。 */
  data: Buffer
  patched: boolean
}

export type NormalizeResult = 'patched' | 'clean' | 'skipped'

// Node ≥20.15 自带 crc32；旧运行时回退到查表实现。
const crc32 = (buf: Buffer): number => {
  const native = (zlib as unknown as { crc32?: (b: Buffer) => number }).crc32
  if (native) return native(buf)
  let table: number[] | null = null
  if (!table) {
    table = []
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const findEocd = (buf: Buffer): number => {
  // EOCD 至少 22 字节，注释最长 65535；从尾部往前扫签名。
  const min = Math.max(0, buf.length - 22 - 0xffff)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

const parseZip = (buf: Buffer): ZipEntry[] | null => {
  const eocd = findEocd(buf)
  if (eocd < 0) return null
  const count = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  // zip64（0xFFFF/0xFFFFFFFF 哨兵）不是 pandoc 的产物，遇到了就不碰。
  if (count === 0xffff || cdOffset === 0xffffffff || cdOffset + 4 > buf.length) return null

  const entries: ZipEntry[] = []
  let pos = cdOffset
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CDH_SIG) return null
    const flags = buf.readUInt16LE(pos + 8)
    const method = buf.readUInt16LE(pos + 10)
    const crc = buf.readUInt32LE(pos + 16)
    const csize = buf.readUInt32LE(pos + 20)
    const usize = buf.readUInt32LE(pos + 24)
    const nameLength = buf.readUInt16LE(pos + 28)
    const extraLength = buf.readUInt16LE(pos + 30)
    const commentLength = buf.readUInt16LE(pos + 32)
    const localHeaderOffset = buf.readUInt32LE(pos + 42)
    if (csize === 0xffffffff || localHeaderOffset === 0xffffffff) return null
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLength)

    // 本地头里的 name/extra 长度可能与中央目录不同，数据偏移必须按本地头算。
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== LFH_SIG) return null
    const localNameLength = buf.readUInt16LE(localHeaderOffset + 26)
    const localExtraLength = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength
    if (dataStart + csize > buf.length) return null
    const compressed = buf.subarray(dataStart, dataStart + csize)

    let data: Buffer
    if (method === 0) {
      data = Buffer.from(compressed)
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed)
      } catch {
        return null
      }
    } else {
      return null
    }
    if (data.length !== usize) return null

    entries.push({
      name,
      flags,
      method,
      modTime: buf.readUInt16LE(pos + 12),
      modDate: buf.readUInt16LE(pos + 14),
      crc32: crc,
      compressedSize: csize,
      uncompressedSize: usize,
      versionMadeBy: buf.readUInt16LE(pos + 4),
      versionNeeded: buf.readUInt16LE(pos + 6),
      externalAttrs: buf.readUInt32LE(pos + 38),
      localHeaderOffset,
      data,
      patched: false
    })
    void extraLength
    void commentLength
    pos += 46 + nameLength
  }
  return entries
}

/**
 * `<ns0:Relationship …>` → `<Relationship …>`：根元素声明了默认命名空间，
 * 剥掉未声明的前缀即合法。先替换闭标签再换开标签（两者无子串纠缠）。
 */
const stripUndeclaredNs0 = (xml: Buffer): Buffer =>
  Buffer.from(
    xml.toString('utf8').replaceAll('</ns0:', '</').replaceAll('<ns0:', '<'),
    'utf8'
  )

const rebuild = (entries: ZipEntry[]): Buffer => {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    // 所有条目都以解压态保存在 e.data 里：method 8 的（含未修补条目）统一
    // 重压缩，method 0 原样写回；CRC 一律按解压态重算。
    const method = e.method
    const data = method === 8 ? zlib.deflateRawSync(e.data) : e.data
    const crc = crc32(e.data)

    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(LFH_SIG, 0)
    lfh.writeUInt16LE(e.versionNeeded, 4)
    lfh.writeUInt16LE(e.flags, 6)
    lfh.writeUInt16LE(method, 8)
    lfh.writeUInt16LE(e.modTime, 10)
    lfh.writeUInt16LE(e.modDate, 12)
    lfh.writeUInt32LE(crc, 14)
    lfh.writeUInt32LE(data.length, 18)
    lfh.writeUInt32LE(e.data.length, 22)
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28)
    parts.push(lfh, nameBuf, data)

    const cdh = Buffer.alloc(46)
    cdh.writeUInt32LE(CDH_SIG, 0)
    cdh.writeUInt16LE(e.versionMadeBy, 4)
    cdh.writeUInt16LE(e.versionNeeded, 6)
    cdh.writeUInt16LE(e.flags, 8)
    cdh.writeUInt16LE(method, 10)
    cdh.writeUInt16LE(e.modTime, 12)
    cdh.writeUInt16LE(e.modDate, 14)
    cdh.writeUInt32LE(crc, 16)
    cdh.writeUInt32LE(data.length, 20)
    cdh.writeUInt32LE(e.data.length, 24)
    cdh.writeUInt16LE(nameBuf.length, 28)
    cdh.writeUInt32LE(e.externalAttrs, 38)
    cdh.writeUInt32LE(offset, 42)
    central.push(cdh, nameBuf)

    offset += lfh.length + nameBuf.length + data.length
  }

  const cdStart = offset
  const centralBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD_SIG, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(cdStart, 16)

  return Buffer.concat([...parts, centralBuf, eocd])
}

/**
 * 把 `outputPath` docx 里带未声明 `ns0:` 前缀的 `.rels` 规范化。
 * 没有 ns0 时不动文件；任何解析/重排异常都原样跳过并告警。
 */
export const normalizeDocxRels = async(outputPath: string): Promise<NormalizeResult> => {
  let result: NormalizeResult = 'skipped'
  try {
    const buf = await fs.promises.readFile(outputPath)
    const entries = parseZip(buf)
    if (!entries) {
      log.warn(`[docx-rels] ${outputPath}: zip 结构未按预期解析，跳过规范化`)
      return result
    }
    for (const entry of entries) {
      if (!entry.name.endsWith('.rels')) continue
      if (!entry.data.toString('utf8').includes('<ns0:')) continue
      entry.data = stripUndeclaredNs0(entry.data)
      entry.patched = true
    }
    if (!entries.some(e => e.patched)) return 'clean'

    await fs.promises.writeFile(outputPath, rebuild(entries))
    result = 'patched'
  } catch (error) {
    log.warn(`[docx-rels] ${outputPath}: 规范化失败（导出保留原样）`, error)
    result = 'skipped'
  }
  return result
}

/** 仅供单测：读回某个成员的解压内容。 */
export const readZipMember = (buf: Buffer, name: string): Buffer | null => {
  const entries = parseZip(buf)
  return entries?.find(e => e.name === name)?.data ?? null
}
