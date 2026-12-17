/**
 * dsh-skills-engine · 导入/解包/校验层。
 *
 * 输入统一成 entries = [{ path, data:Buffer }]：
 *   - 文件夹上传：浏览器给的相对路径；
 *   - ZIP：lib/zip.mjs 解出的普通文件；
 *   - 单 .md：一个顶层 SKILL.md 或一个普通 .md 文件。
 *
 * 一次只安装一个受管技能（用户确认的策略）。文件夹/zip 必须在技能根目录有
 * SKILL.md；只有「单独选择 .md 文件」时才允许把 .md 当成技能正文。
 */
import path from 'node:path'
import { readZip, normalizeEntryPath, isIgnoredPath, ZipError, ZIP_LIMITS } from './zip.mjs'
import { readSkillFile, SkillParseError } from './frontmatter.mjs'
import { isValidSkillName } from './paths.mjs'
import { installPackage, buildSkillMarkdown, SkillStoreError } from './store.mjs'

export const IMPORT_LIMITS = {
  maxFiles: 2000,
  maxFileBytes: 100 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
  maxZipBytes: 100 * 1024 * 1024,
  maxZipUncompressed: 200 * 1024 * 1024,
}

const EXTRA_IGNORED = new Set(['.git', 'node_modules', '__pycache__', '.svn', '.hg'])

export class ImportError extends Error {
  constructor (message, code = 'IMPORT_ERROR', statusCode = 400) {
    super(message)
    this.name = 'ImportError'
    this.code = code
    this.statusCode = statusCode
  }
}

function shouldIgnore (p) {
  if (isIgnoredPath(p)) return true
  return p.split('/').some(seg => EXTRA_IGNORED.has(seg))
}

export function safeRelativePath (raw) {
  try {
    return normalizeEntryPath(raw)
  } catch (e) {
    throw new ImportError(`文件路径不合法：${raw}（${e.message}）`, 'BAD_PATH')
  }
}

/** 解码一组 base64 上传文件，并做大小/数量上限检查。 */
export function decodeBase64Files (files, label = '上传文件') {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ImportError(`${label}为空`, 'EMPTY_UPLOAD')
  }
  if (files.length > IMPORT_LIMITS.maxFiles) {
    throw new ImportError(`${label}文件数超过上限（${IMPORT_LIMITS.maxFiles}）`, 'TOO_MANY_FILES', 413)
  }
  const out = []
  let total = 0
  for (const f of files) {
    if (!f || typeof f.path !== 'string') throw new ImportError(`${label}里有缺少路径的文件`, 'BAD_PATH')
    let b64 = typeof f.dataBase64 === 'string' ? f.dataBase64 : ''
    if (b64.startsWith('data:')) {
      const at = b64.indexOf(',')
      b64 = at >= 0 ? b64.slice(at + 1) : ''
    }
    if (b64.length > Math.ceil(IMPORT_LIMITS.maxFileBytes * 4 / 3) + 8) {
      throw new ImportError(`文件太大：${f.path}`, 'TOO_LARGE', 413)
    }
    const data = Buffer.from(b64, 'base64')
    if (data.length > IMPORT_LIMITS.maxFileBytes) {
      throw new ImportError(`文件太大：${f.path}（${data.length} 字节）`, 'TOO_LARGE', 413)
    }
    total += data.length
    if (total > IMPORT_LIMITS.maxTotalBytes) {
      throw new ImportError(`上传内容总大小超过上限（${IMPORT_LIMITS.maxTotalBytes} 字节）`, 'TOO_LARGE', 413)
    }
    out.push({ path: f.path, data })
  }
  return out
}

/** 解码并读取 ZIP base64。 */
export function readZipBase64 (zipBase64) {
  if (typeof zipBase64 !== 'string' || !zipBase64) {
    throw new ImportError('缺少 ZIP 文件内容', 'MISSING_ZIP')
  }
  if (zipBase64.length > Math.ceil(IMPORT_LIMITS.maxZipBytes * 4 / 3) + 8) {
    throw new ImportError(`ZIP 文件太大（上限 ${IMPORT_LIMITS.maxZipBytes} 字节）`, 'TOO_LARGE', 413)
  }
  const buf = Buffer.from(zipBase64.replace(/^data:[^,]*,/, ''), 'base64')
  if (buf.length > IMPORT_LIMITS.maxZipBytes) {
    throw new ImportError(`ZIP 文件太大（${buf.length} 字节）`, 'TOO_LARGE', 413)
  }
  try {
    return readZip(buf, {
      maxEntries: Math.max(ZIP_LIMITS.maxEntries, IMPORT_LIMITS.maxFiles),
      maxFileSize: IMPORT_LIMITS.maxFileBytes,
      maxTotalSize: IMPORT_LIMITS.maxZipUncompressed,
      maxCompressionRatio: 250,
    })
  } catch (e) {
    if (e instanceof ZipError) throw new ImportError(`压缩包无法读取：${e.message}`, e.code === 'TOO_LARGE' ? 'TOO_LARGE' : 'BAD_ZIP', 400)
    throw e
  }
}

/**
 * 标准化并过滤文件。只保留普通相对路径；跳过 OS/开发目录垃圾；
 * 检查文件数量、大小、路径重复（Windows 大小写不敏感）。
 */
export function normalizeEntries (entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ImportError('没有可导入的文件', 'EMPTY_UPLOAD')
  }
  if (entries.length > IMPORT_LIMITS.maxFiles) {
    throw new ImportError(`文件数超过上限（${IMPORT_LIMITS.maxFiles}）`, 'TOO_MANY_FILES', 413)
  }
  const out = []
  const seen = new Set()
  let total = 0
  for (const entry of entries) {
    if (!entry || typeof entry.path !== 'string' || !Buffer.isBuffer(entry.data)) continue
    const path = safeRelativePath(entry.path)
    if (shouldIgnore(path)) continue
    if (path.split('/').some(seg => seg === '')) continue
    const key = path.toLowerCase()
    if (seen.has(key)) throw new ImportError(`上传内容里有重名文件：${path}`, 'DUPLICATE_PATH')
    seen.add(key)
    if (entry.data.length > IMPORT_LIMITS.maxFileBytes) {
      throw new ImportError(`文件太大：${path}`, 'TOO_LARGE', 413)
    }
    total += entry.data.length
    if (total > IMPORT_LIMITS.maxTotalBytes) {
      throw new ImportError('技能文件总大小超过上限', 'TOO_LARGE', 413)
    }
    out.push({ path, data: entry.data })
  }
  if (out.length === 0) throw new ImportError('没有可导入的有效文件', 'EMPTY_UPLOAD')
  return out
}

/** 如果所有条目共享同一个顶层目录，剥掉它（ZIP/仓库 wrapper）。 */
export function stripCommonTopDirectory (entries) {
  if (!entries.length) return entries
  const first = entries[0].path.split('/')[0]
  if (!first) return entries
  if (!entries.every(e => e.path.split('/')[0] === first && e.path.includes('/'))) return entries
  return entries.map(e => ({ ...e, path: e.path.slice(first.length + 1) }))
}

function depthOf (p) {
  return p === '' ? 0 : p.split('/').length
}

/** 找顶层技能根目录（同一棵树里嵌套的 SKILL.md 不单独算技能）。 */
export function findSkillRoots (entries) {
  const candidates = []
  for (const e of entries) {
    const base = e.path.split('/').pop().toLowerCase()
    if (base !== 'skill.md') continue
    const dir = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : ''
    candidates.push(dir)
  }
  const unique = [...new Set(candidates)]
  unique.sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b))
  const kept = []
  for (const root of unique) {
    if (root === '') { kept.length = 0; kept.push(''); break }
    if (kept.some(k => k === '' || root === k || root.startsWith(k + '/'))) continue
    kept.push(root)
  }
  return kept
}

function parseSkillText (text, sourceLabel) {
  try {
    const parsed = readSkillFile(text)
    if (!isValidSkillName(parsed.name)) {
      throw new ImportError(
        `技能名称「${parsed.name}」不合法：只能使用小写字母、数字和连字符（例如 my-skill）`,
        'INVALID_NAME',
      )
    }
    return parsed
  } catch (e) {
    if (e instanceof ImportError) throw e
    if (e instanceof SkillParseError) {
      throw new ImportError(`${sourceLabel ? sourceLabel + '：' : ''}${e.message}`, e.code || 'INVALID_SKILL')
    }
    throw e
  }
}

function packageFromRoot (entries, root) {
  const prefix = root === '' ? '' : root + '/'
  const raw = entries
    .filter(e => root === '' || e.path === root || e.path.startsWith(prefix))
    .map(e => ({ ...e, rel: root === '' ? e.path : e.path.slice(prefix.length) }))
    .filter(e => e.rel && !shouldIgnore(e.rel))
  if (!raw.length) throw new ImportError('技能目录为空', 'EMPTY_SKILL')
  let skillEntry = null
  for (const e of raw) {
    if (e.rel.toLowerCase() === 'skill.md') { skillEntry = e; break }
  }
  if (!skillEntry) throw new ImportError('技能目录里没有 SKILL.md', 'NO_SKILL_MD')
  const text = skillEntry.data.toString('utf8')
  const parsed = parseSkillText(text, root ? `技能目录「${root}」` : 'SKILL.md')
  const files = []
  for (const e of raw) {
    files.push({
      path: e.rel.toLowerCase() === 'skill.md' ? 'SKILL.md' : e.rel,
      data: e.data,
    })
  }
  return {
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
    files,
  }
}

/**
 * 从标准化 entries 准备一个技能包。
 * @param {{path:string,data:Buffer}[]} entries
 * @param {{allowFlatMd?:boolean, sourceLabel?:string}} options
 */
export function preparePackage (entries, options = {}) {
  const normalized = normalizeEntries(entries)
  const roots = findSkillRoots(normalized)
  const label = options.sourceLabel || '技能包'
  if (roots.length > 1) {
    const list = roots.map(r => r || '<根目录>').join('、')
    throw new ImportError(
      `一次只能导入一个技能：发现多个 SKILL.md（${list}）。请只打包一个技能文件夹，或指定要安装的子目录。`,
      'MULTIPLE_SKILLS',
    )
  }
  if (roots.length === 1) {
    return packageFromRoot(normalized, roots[0])
  }
  // 无 SKILL.md：只允许“单独选择 .md 文件”的路径
  const flat = normalized.filter(e => !e.path.includes('/') && /\.md$/i.test(e.path))
  if (options.allowFlatMd) {
    if (flat.length > 1) {
      throw new ImportError('一次只能导入一个技能：请只选择一个 .md 文件', 'MULTIPLE_SKILLS')
    }
    if (flat.length === 1) {
      const text = flat[0].data.toString('utf8')
      const parsed = parseSkillText(text, flat[0].path)
      return {
        name: parsed.name,
        description: parsed.description,
        ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
        files: [{ path: 'SKILL.md', data: flat[0].data }],
      }
    }
  }
  throw new ImportError(
    options.allowFlatMd
      ? '没有找到 SKILL.md，也没有找到可导入的 .md 技能文件'
      : `${label}里没有找到 SKILL.md：文件夹或 .zip 需要包含 SKILL.md 文件`,
    'NO_SKILL_MD',
  )
}

/** 解析浏览器上传内容，返回待安装的技能包（不写盘）。 */
export function prepareUploadPayload (payload) {
  if (!payload || typeof payload !== 'object') throw new ImportError('请求内容为空', 'BAD_REQUEST')
  const kind = payload.kind
  let entries
  let allowFlatMd = false
  if (kind === 'zip') {
    entries = normalizeEntries(readZipBase64(payload.zipBase64))
  } else if (kind === 'files') {
    const raw = decodeBase64Files(payload.files)
    entries = normalizeEntries(raw)
    allowFlatMd = entries.every(e => !e.path.includes('/'))
  } else {
    throw new ImportError('未知的上传类型：只支持 zip / files', 'BAD_REQUEST')
  }
  return preparePackage(entries, {
    allowFlatMd,
    sourceLabel: kind === 'zip' ? '压缩包' : '上传内容',
  })
}

/** 导入浏览器直接上传的内容（folder / zip / 单 md）。 */
export function installUploadPayload (payload, options = {}) {
  const pkg = prepareUploadPayload(payload)
  return installPackage(pkg, { overwrite: options.overwrite === true })
}

/** 从单段 .md 文本安装（Agent 的 .md URL 等）。 */
export function installMarkdownText (text, options = {}) {
  const entries = normalizeEntries([{ path: 'SKILL.md', data: Buffer.from(String(text), 'utf8') }])
  const pkg = preparePackage(entries, { allowFlatMd: false, sourceLabel: '.md 文件' })
  return installPackage(pkg, { overwrite: options.overwrite === true })
}

/** 从 entries 安装（Agent 的本地文件夹 / ZIP / GitHub 仓库）。 */
export function installEntries (entries, options = {}) {
  const normalized = normalizeEntries(entries)
  const pkg = preparePackage(normalized, { allowFlatMd: false, sourceLabel: options.sourceLabel || '技能来源' })
  return installPackage(pkg, { overwrite: options.overwrite === true })
}

/** Agent 直接创建技能，返回待安装的技能包（不写盘）。 */
export function prepareCreatePackage ({ name, description, content, whenToUse, resources }) {
  if (!isValidSkillName(name)) {
    throw new ImportError('技能名称不合法：只能使用小写字母、数字和连字符（例如 my-skill）', 'INVALID_NAME')
  }
  const files = []
  let total = 0
  try {
    const skillMd = buildSkillMarkdown({ name, description, whenToUse, body: content })
    files.push({ path: 'SKILL.md', data: Buffer.from(skillMd, 'utf8') })
    total += Buffer.byteLength(skillMd)
  } catch (e) {
    if (e instanceof SkillStoreError) throw new ImportError(e.message, e.code)
    throw e
  }
  if (resources !== undefined) {
    if (!Array.isArray(resources)) throw new ImportError('resources 必须是数组', 'BAD_RESOURCES')
    if (resources.length > IMPORT_LIMITS.maxFiles - 1) throw new ImportError('资源文件过多', 'TOO_MANY_FILES', 413)
    for (const r of resources) {
      if (!r || typeof r.path !== 'string' || typeof r.content !== 'string') {
        throw new ImportError('resources 里的每一项都需要 path 和 content', 'BAD_RESOURCES')
      }
      const rel = safeRelativePath(r.path.replace(/\\/g, '/'))
      if (rel.toLowerCase() === 'skill.md') throw new ImportError('资源不能覆盖 SKILL.md', 'BAD_PATH')
      const data = Buffer.from(r.content, 'utf8')
      if (data.length > IMPORT_LIMITS.maxFileBytes) throw new ImportError(`资源文件太大：${rel}`, 'TOO_LARGE', 413)
      total += data.length
      if (total > IMPORT_LIMITS.maxTotalBytes) throw new ImportError('技能总大小超过上限', 'TOO_LARGE', 413)
      files.push({ path: rel, data })
    }
  }
  return { name, description, whenToUse, files }
}

/** Agent 直接创建技能：name + description + 正文 + 可选文本资源。 */
export function createManagedSkill (args) {
  return installPackage(prepareCreatePackage(args), { overwrite: args?.overwrite === true })
}