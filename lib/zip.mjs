/**
 * dsh-skills-engine · 最小 ZIP 读取器（零依赖；只用 node:zlib）。
 *
 * 只做“读”：解析中央目录，支持 stored(0) 与 deflate(8)，校验 CRC32，拒绝加密、
 * 路径穿越、绝对路径、软链接、超限条目。只解压普通文件，目录条目自动略过。
 * 不做 ZIP64（受管理的技能包体量远小于 4GB；超过限制会直接报错）。
 */
import zlib from 'node:zlib'

export class ZipError extends Error {
  constructor (message, code = 'ZIP_ERROR') {
    super(message)
    this.name = 'ZipError'
    this.code = code
  }
}

export const ZIP_LIMITS = {
  maxEntries: 4000,
  maxFileSize: 100 * 1024 * 1024,
  maxTotalSize: 256 * 1024 * 1024,
  maxCompressionRatio: 250,
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

export function crc32 (buf) {
  let c = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

const SIG_EOCD = 0x06054b50
const SIG_CD = 0x02014b50
const SIG_LOCAL = 0x04034b50

function u16 (buf, off) { return buf.readUInt16LE(off) }
function u32 (buf, off) { return buf.readUInt32LE(off) }

function findEocd (buf) {
  // EOCD 至少 22 字节，注释最长 65535
  const min = Math.max(0, buf.length - 22 - 0xFFFF)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i
  }
  return -1
}

function decodeName (buf, flags) {
  if (flags & 0x800) return buf.toString('utf8')
  // 没有 UTF-8 标记：先按 UTF-8 试，失败再用 latin1（中文 ZIP 常见是 UTF-8 未打标记）
  const utf8 = buf.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  return buf.toString('latin1')
}

/**
 * 规范并校验一个 ZIP 条目路径。返回安全相对路径（正斜杠），或抛出 ZipError。
 */
export function normalizeEntryPath (raw) {
  let p = String(raw ?? '').replace(/\\/g, '/')
  p = p.replace(/^\uFEFF/, '')
  if (p === '' ) throw new ZipError('ZIP 里有空文件名', 'BAD_PATH')
  if (p.includes('\0')) throw new ZipError('ZIP 里有非法文件名', 'BAD_PATH')
  if (p.startsWith('/')) throw new ZipError(`ZIP 里不允许绝对路径：${raw}`, 'BAD_PATH')
  if (/^[A-Za-z]:/.test(p)) throw new ZipError(`ZIP 里不允许盘符路径：${raw}`, 'BAD_PATH')
  const parts = []
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') throw new ZipError(`ZIP 里不允许 .. 路径：${raw}`, 'BAD_PATH')
    // Windows 保留设备名等直接作为普通名字复制过去会出问题，拒掉
    if (/[<>:"|?*]/.test(seg) || /[\x00-\x1f]/.test(seg)) throw new ZipError(`ZIP 里文件名含非法字符：${raw}`, 'BAD_PATH')
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(seg)) throw new ZipError(`ZIP 里文件名不合法：${raw}`, 'BAD_PATH')
    if (/[. ]$/.test(seg)) throw new ZipError(`ZIP 里文件名不能以点或空格结尾：${raw}`, 'BAD_PATH')
    parts.push(seg)
  }
  if (parts.length === 0) throw new ZipError('ZIP 里有空路径', 'BAD_PATH')
  return parts.join('/')
}

const IGNORED_NAMES = new Set(['__MACOSX', '.DS_Store', 'Thumbs.db', 'desktop.ini'])

export function isIgnoredPath (p) {
  return p.split('/').some(seg => IGNORED_NAMES.has(seg) || seg.startsWith('._'))
}

/**
 * 读取 ZIP，返回普通文件条目列表（不含目录、不含 __MACOSX 等）。
 * @param {Buffer|Uint8Array} input
 * @param {Partial<typeof ZIP_LIMITS>} [limits]
 * @returns {{ path: string, data: Buffer }[]}
 */
export function readZip (input, limits = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)
  const lim = { ...ZIP_LIMITS, ...limits }
  if (buf.length < 22) throw new ZipError('不是有效的 ZIP 文件（太小）', 'NOT_ZIP')
  const eocd = findEocd(buf)
  if (eocd < 0) throw new ZipError('不是有效的 ZIP 文件（找不到中央目录）', 'NOT_ZIP')
  if (eocd >= 20 && u32(buf, eocd - 20) === 0x07064b50) {
    throw new ZipError('不支持 ZIP64 格式的压缩包，请重新打包为普通 ZIP', 'ZIP64_UNSUPPORTED')
  }
  let total = u16(buf, eocd + 10)
  let cdSize = u32(buf, eocd + 12)
  let cdOffset = u32(buf, eocd + 16)
  const commentLen = u16(buf, eocd + 20)
  if (eocd + 22 + commentLen > buf.length) throw new ZipError('ZIP 注释长度异常', 'NOT_ZIP')
  if (total === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) {
    throw new ZipError('不支持 ZIP64 格式的压缩包，请重新打包为普通 ZIP', 'ZIP64_UNSUPPORTED')
  }
  if (total > lim.maxEntries) throw new ZipError(`ZIP 内文件过多（${total} > ${lim.maxEntries}）`, 'TOO_MANY_ENTRIES')
  if (cdOffset + cdSize > buf.length) throw new ZipError('ZIP 中央目录越界', 'CORRUPT')

  const entries = []
  let pos = cdOffset
  let totalSize = 0
  for (let index = 0; index < total; index++) {
    if (pos + 46 > buf.length || u32(buf, pos) !== SIG_CD) throw new ZipError('ZIP 中央目录损坏', 'CORRUPT')
    const flags = u16(buf, pos + 8)
    const method = u16(buf, pos + 10)
    const crc = u32(buf, pos + 16)
    const compSize = u32(buf, pos + 20)
    const uncompSize = u32(buf, pos + 24)
    const nameLen = u16(buf, pos + 28)
    const extraLen = u16(buf, pos + 30)
    const commentLength = u16(buf, pos + 32)
    const externalAttr = u32(buf, pos + 38)
    const localOffset = u32(buf, pos + 42)
    if (pos + 46 + nameLen + extraLen + commentLength > buf.length) throw new ZipError('ZIP 中央目录越界', 'CORRUPT')
    const rawName = decodeName(buf.subarray(pos + 46, pos + 46 + nameLen), flags)
    pos += 46 + nameLen + extraLen + commentLength

    if (flags & 0x1) throw new ZipError(`ZIP 里的「${rawName}」已加密，不支持`, 'ENCRYPTED')
    const isDir = rawName.endsWith('/') || rawName.endsWith('\\')
    if (isDir) continue
    // Unix 软链接：外部属性高 16 位是 st_mode，文件类型 0o120000
    const unixMode = (externalAttr >>> 16) & 0xFFFF
    if ((unixMode & 0o170000) === 0o120000) throw new ZipError(`ZIP 里不允许软链接：${rawName}`, 'BAD_PATH')
    const path = normalizeEntryPath(rawName)
    if (isIgnoredPath(path)) continue
    if (entries.some(e => e.path.toLowerCase() === path.toLowerCase())) {
      throw new ZipError(`ZIP 里有重名文件：${path}`, 'DUPLICATE_PATH')
    }
    if (uncompSize > lim.maxFileSize) throw new ZipError(`ZIP 里的「${path}」太大（${uncompSize} 字节）`, 'TOO_LARGE')
    totalSize += uncompSize
    if (totalSize > lim.maxTotalSize) throw new ZipError(`ZIP 解压后总大小超过限制（${lim.maxTotalSize} 字节）`, 'TOO_LARGE')
    if (uncompSize > 0 && compSize === 0) throw new ZipError(`ZIP 里的「${path}」数据异常`, 'CORRUPT')
    if (compSize > 0 && uncompSize / compSize > lim.maxCompressionRatio) {
      throw new ZipError(`ZIP 里的「${path}」压缩比异常，拒绝解压`, 'TOO_LARGE')
    }
    if (compSize > lim.maxFileSize * 2) throw new ZipError(`ZIP 里的「${path}」压缩数据太大`, 'TOO_LARGE')

    if (localOffset + 30 > buf.length || u32(buf, localOffset) !== SIG_LOCAL) throw new ZipError(`ZIP 里的「${path}」本地文件头损坏`, 'CORRUPT')
    const localNameLen = u16(buf, localOffset + 26)
    const localExtraLen = u16(buf, localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    if (dataStart + compSize > buf.length) throw new ZipError(`ZIP 里的「${path}」数据越界`, 'CORRUPT')
    const compressed = buf.subarray(dataStart, dataStart + compSize)
    let data
    if (method === 0) {
      data = Buffer.from(compressed)
    } else if (method === 8) {
      if (compSize === 0 && uncompSize === 0) {
        data = Buffer.alloc(0)
      } else {
        try {
          data = zlib.inflateRawSync(compressed, { maxOutputLength: Math.max(1, uncompSize + 1024) })
        } catch (e) {
          throw new ZipError(`解压「${path}」失败：${e.message}`, 'INFLATE_FAILED')
        }
      }
    } else {
      throw new ZipError(`ZIP 里「${path}」使用了不支持的压缩方式（${method}）`, 'UNSUPPORTED_METHOD')
    }
    if (data.length !== uncompSize) throw new ZipError(`ZIP 里的「${path}」大小与目录记录不符`, 'CORRUPT')
    if (crc32(data) !== crc) throw new ZipError(`ZIP 里的「${path}」CRC 校验失败（压缩包可能损坏）`, 'CRC_MISMATCH')
    entries.push({ path, data })
  }
  return entries
}
