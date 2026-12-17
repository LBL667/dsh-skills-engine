/**
 * dsh-skills-engine · Agent 安装来源读取。
 *
 * 支持：
 *   - GitHub 仓库 URL / tree / blob；
 *   - 直接 .zip URL、直接 .md URL；
 *   - 本地文件夹 / .zip / .md。
 *
 * 只负责把远程/本地来源变成 entries，不写受管目录；写盘统一交给 ops/store。
 * 不访问原生技能目录，也不做不相关的安全扫描。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { readZip, ZipError } from './zip.mjs'
import { normalizeEntries, stripCommonTopDirectory, IMPORT_LIMITS } from './ops.mjs'

export class SourceError extends Error {
  constructor (message, code = 'SOURCE_ERROR', statusCode = 400) {
    super(message)
    this.name = 'SourceError'
    this.code = code
    this.statusCode = statusCode
  }
}

const LOCAL_SKIP_DIRS = new Set(['.git', 'node_modules', '__MACOSX', '__pycache__', '.svn', '.hg'])
const LOCAL_SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

const UA = 'dsh-skills-engine/0.1.0'
const GITHUB_HEADERS = { accept: 'application/vnd.github+json', 'user-agent': UA }

function expandHome (p) {
  if (typeof p === 'string' && (p === '~' || p.startsWith('~/') || p.startsWith('~\\'))) {
    return path.join(os.homedir(), p.slice(2))
  }
  return p
}

function timeoutSignal (millis, signal) {
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(millis) : null
  if (!timeout) return signal
  if (!signal) return timeout
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout])
  return signal
}

async function fetchBytes (url, { signal, maxBytes = IMPORT_LIMITS.maxZipBytes, headers = {} } = {}) {
  let response
  try {
    response = await fetch(url, {
      headers: { 'user-agent': UA, ...headers },
      redirect: 'follow',
      signal: timeoutSignal(60000, signal),
    })
  } catch (e) {
    throw new SourceError(`下载失败：${e.message}`, 'FETCH_FAILED')
  }
  if (!response.ok) {
    const err = new SourceError(`下载失败：HTTP ${response.status}（${url}）`, response.status === 404 ? 'NOT_FOUND' : 'FETCH_FAILED', response.status === 404 ? 404 : 400)
    err.httpStatus = response.status
    throw err
  }
  const length = Number(response.headers.get('content-length') || 0)
  if (length > maxBytes) throw new SourceError(`文件太大（${length} 字节，上限 ${maxBytes}）`, 'TOO_LARGE', 413)
  let bytes
  try { bytes = await response.arrayBuffer() } catch (e) {
    throw new SourceError(`读取下载内容失败：${e.message}`, 'FETCH_FAILED')
  }
  if (bytes.byteLength > maxBytes) throw new SourceError(`文件太大（${bytes.byteLength} 字节，上限 ${maxBytes}）`, 'TOO_LARGE', 413)
  return { buffer: Buffer.from(bytes), contentType: response.headers.get('content-type') || '' }
}

async function fetchText (url, options = {}) {
  const { buffer, contentType } = await fetchBytes(url, { ...options, maxBytes: 4 * 1024 * 1024, headers: { accept: 'text/markdown,text/plain,*/*' } })
  return { text: buffer.toString('utf8'), contentType }
}

function encodeRef (ref) {
  return String(ref).split('/').map(encodeURIComponent).join('/')
}

function parseGithubUrl (url) {
  const u = new URL(url)
  if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null
  const segs = u.pathname.split('/').filter(Boolean)
  if (segs.length < 2) return null
  const owner = segs[0]
  const repo = segs[1].replace(/\.git$/i, '')
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null
  if (segs.length === 2) return { kind: 'repo', owner, repo }
  if (segs[2] === 'tree' && segs.length >= 4) {
    return { kind: 'repo', owner, repo, branch: segs[3], subpath: segs.slice(4).join('/') }
  }
  if (segs[2] === 'blob' && segs.length >= 5) {
    return { kind: 'blob', owner, repo, branch: segs[3], filePath: segs.slice(4).join('/') }
  }
  return { kind: 'unsupported', owner, repo }
}

async function githubDefaultBranch (owner, repo, signal) {
  try {
    const { buffer } = await fetchBytes(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
      signal,
      maxBytes: 2 * 1024 * 1024,
      headers: GITHUB_HEADERS,
    })
    const data = JSON.parse(buffer.toString('utf8'))
    return typeof data.default_branch === 'string' ? data.default_branch : null
  } catch {
    return null
  }
}

async function downloadGithubRepo (owner, repo, explicitBranch, signal) {
  const branches = []
  if (explicitBranch) branches.push(explicitBranch)
  else {
    const def = await githubDefaultBranch(owner, repo, signal)
    if (def) branches.push(def)
    branches.push('main', 'master')
  }
  const unique = [...new Set(branches)]
  const errors = []
  for (const branch of unique) {
    const ref = encodeRef(branch)
    const urls = [
      `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/refs/heads/${ref}`,
      `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${ref}`,
    ]
    for (const url of urls) {
      try {
        const { buffer } = await fetchBytes(url, { signal })
        if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) {
          return { branch, buffer }
        }
      } catch (e) {
        errors.push(e.message)
        if (e.httpStatus && e.httpStatus !== 404) break
      }
    }
  }
  // 最后兜底：codeload 的 HEAD 通常指向默认分支
  if (!explicitBranch) {
    try {
      const { buffer } = await fetchBytes(`https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/HEAD`, { signal })
      if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) return { branch: 'HEAD', buffer }
    } catch (e) { errors.push(e.message) }
  }
  throw new SourceError(`无法下载 GitHub 仓库 ${owner}/${repo} 的 ZIP。${errors.slice(-2).join('；')}`, 'FETCH_FAILED')
}

function masterRoot (entries) {
  return stripCommonTopDirectory(entries)
}

function filterSubpath (entries, subpath) {
  const raw = String(subpath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!raw) return entries
  if (raw.split('/').some(seg => seg === '..')) throw new SourceError('子目录路径不合法', 'BAD_PATH')
  const selected = entries.filter(e => e.path === raw || e.path.startsWith(raw + '/'))
  if (!selected.length) {
    throw new SourceError(`在来源里没有找到子目录：${raw}`, 'SUBPATH_NOT_FOUND', 404)
  }
  return selected
}

async function entriesFromGithubUrl (url, { subpath, signal } = {}) {
  const info = parseGithubUrl(url)
  if (!info || info.kind === 'unsupported') {
    throw new SourceError('只支持 GitHub 仓库根地址、/tree/<分支>/<子目录> 或 /blob/<分支>/文件', 'BAD_GITHUB_URL')
  }
  if (info.kind === 'blob') {
    if (!/\.md$/i.test(info.filePath)) {
      throw new SourceError('GitHub /blob 只支持 .md / SKILL.md 文件；要安装整个技能请给仓库或 tree 目录链接', 'BAD_SOURCE')
    }
    const raw = `https://raw.githubusercontent.com/${encodeURIComponent(info.owner)}/${encodeURIComponent(info.repo)}/${encodeRef(info.branch)}/${info.filePath.split('/').map(encodeURIComponent).join('/')}`
    const { text } = await fetchText(raw, { signal })
    return { entries: [{ path: 'SKILL.md', data: Buffer.from(text, 'utf8') }], archive: false, label: url }
  }
  const { buffer } = await downloadGithubRepo(info.owner, info.repo, info.branch, signal)
  let entries
  try {
    entries = readZip(buffer, {
      maxEntries: Math.max(4000, IMPORT_LIMITS.maxFiles),
      maxFileSize: IMPORT_LIMITS.maxFileBytes,
      maxTotalSize: IMPORT_LIMITS.maxZipUncompressed,
      maxCompressionRatio: 250,
    })
  } catch (e) {
    if (e instanceof ZipError) throw new SourceError(`仓库 ZIP 无法读取：${e.message}`, 'BAD_ZIP')
    throw e
  }
  entries = normalizeEntries(masterRoot(entries))
  const chosenSubpath = subpath || info.subpath || ''
  if (chosenSubpath) entries = normalizeEntries(filterSubpath(entries, chosenSubpath))
  return { entries, archive: true, label: url }
}

async function entriesFromUrl (url, { subpath, signal } = {}) {
  const gh = parseGithubUrl(url)
  if (gh && gh.kind !== 'unsupported') return entriesFromGithubUrl(url, { subpath, signal })
  const pathname = (() => { try { return new URL(url).pathname } catch { return '' } })()
  if (/\.md$/i.test(pathname)) {
    const { text } = await fetchText(url, { signal })
    return { entries: [{ path: 'SKILL.md', data: Buffer.from(text, 'utf8') }], archive: false, label: url }
  }
  const { buffer, contentType } = await fetchBytes(url, { signal })
  if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) {
    let entries
    try {
      entries = readZip(buffer, {
        maxEntries: Math.max(4000, IMPORT_LIMITS.maxFiles),
        maxFileSize: IMPORT_LIMITS.maxFileBytes,
        maxTotalSize: IMPORT_LIMITS.maxZipUncompressed,
        maxCompressionRatio: 250,
      })
    } catch (e) {
      if (e instanceof ZipError) throw new SourceError(`ZIP 无法读取：${e.message}`, 'BAD_ZIP')
      throw e
    }
    entries = normalizeEntries(masterRoot(entries))
    if (subpath) entries = normalizeEntries(filterSubpath(entries, subpath))
    return { entries, archive: true, label: url }
  }
  if (/text\/|markdown/i.test(contentType) || buffer.toString('utf8').trimStart().startsWith('---')) {
    return { entries: [{ path: 'SKILL.md', data: buffer }], archive: false, label: url }
  }
  throw new SourceError('链接返回的不是 ZIP，也不是可识别的 SKILL.md/.md 文件', 'BAD_SOURCE')
}

function readLocalDirectory (dir) {
  const out = []
  let total = 0
  let count = 0
  function walk (current, rel) {
    const entries = fs.readdirSync(current, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const name = entry.name
      if (entry.isDirectory()) {
        if (LOCAL_SKIP_DIRS.has(name)) continue
        walk(path.join(current, name), rel ? rel + '/' + name : name)
        continue
      }
      if (!entry.isFile()) continue
      if (LOCAL_SKIP_FILES.has(name) || name.startsWith('._')) continue
      const full = path.join(current, name)
      const st = fs.statSync(full)
      if (st.size > IMPORT_LIMITS.maxFileBytes) throw new SourceError(`本地文件太大：${full}`, 'TOO_LARGE', 413)
      total += st.size
      count += 1
      if (count > IMPORT_LIMITS.maxFiles) throw new SourceError('本地文件夹文件数超过上限', 'TOO_MANY_FILES', 413)
      if (total > IMPORT_LIMITS.maxTotalBytes) throw new SourceError('本地文件夹总大小超过上限', 'TOO_LARGE', 413)
      out.push({ path: rel ? rel + '/' + name : name, data: fs.readFileSync(full) })
    }
  }
  walk(dir, '')
  return out
}

async function entriesFromLocalPath (localPath, { subpath } = {}) {
  const p = path.resolve(expandHome(localPath))
  let st
  try { st = fs.lstatSync(p) } catch {
    throw new SourceError(`本地路径不存在：${localPath}`, 'NOT_FOUND', 404)
  }
  if (st.isSymbolicLink()) throw new SourceError('不支持符号链接来源', 'BAD_SOURCE')
  if (st.isDirectory()) {
    let entries = normalizeEntries(readLocalDirectory(p))
    if (subpath) entries = normalizeEntries(filterSubpath(entries, subpath))
    return { entries, archive: false, label: p }
  }
  if (!st.isFile()) throw new SourceError('本地来源必须是文件夹、.zip 或 .md 文件', 'BAD_SOURCE')
  if (/\.zip$/i.test(p)) {
    const buffer = fs.readFileSync(p)
    if (buffer.length > IMPORT_LIMITS.maxZipBytes) throw new SourceError('ZIP 文件太大', 'TOO_LARGE', 413)
    let entries
    try {
      entries = readZip(buffer, {
        maxEntries: Math.max(4000, IMPORT_LIMITS.maxFiles),
        maxFileSize: IMPORT_LIMITS.maxFileBytes,
        maxTotalSize: IMPORT_LIMITS.maxZipUncompressed,
        maxCompressionRatio: 250,
      })
    } catch (e) {
      if (e instanceof ZipError) throw new SourceError(`ZIP 无法读取：${e.message}`, 'BAD_ZIP')
      throw e
    }
    entries = normalizeEntries(masterRoot(entries))
    if (subpath) entries = normalizeEntries(filterSubpath(entries, subpath))
    return { entries, archive: true, label: p }
  }
  if (/\.md$/i.test(p)) {
    return { entries: [{ path: 'SKILL.md', data: fs.readFileSync(p) }], archive: false, label: p }
  }
  throw new SourceError('本地来源只支持文件夹、.zip、.md', 'BAD_SOURCE')
}

/**
 * 读取任意来源，返回 entries。调用方还需用 findSkillRoots/preparePackage 选技能。
 * @param {string} source
 * @param {{subpath?:string, signal?:AbortSignal}} options
 */
export async function loadSource (source, options = {}) {
  if (typeof source !== 'string' || !source.trim()) throw new SourceError('缺少安装来源', 'MISSING_SOURCE')
  const raw = source.trim()
  if (/^https?:\/\//i.test(raw)) return entriesFromUrl(raw, options)

  // 允许 GitHub 简写 owner/repo；只有本地路径不存在时才这样解释
  const expanded = expandHome(raw)
  let exists = false
  try { exists = fs.existsSync(path.resolve(expanded)) } catch { /* ignore */ }
  if (!exists && /^[\w.-]+\/[\w.-]+$/.test(raw) && !/^[A-Za-z]:/.test(raw)) {
    return entriesFromGithubUrl(`https://github.com/${raw}`, options)
  }
  return entriesFromLocalPath(raw, options)
}

export function candidatesOf (entries) {
  const normalized = normalizeEntries(entries)
  // 只用于错误展示，不再剥 wrapper——上层 ZIP 已剥过
  return normalized
}

export function localPathResolved (source, cwd) {
  if (/^https?:\/\//i.test(source)) return null
  if (/^[\w.-]+\/[\w.-]+$/.test(source) && !fs.existsSync(path.resolve(cwd || '', expandHome(source)))) return null
  return path.resolve(cwd || process.cwd(), expandHome(source))
}