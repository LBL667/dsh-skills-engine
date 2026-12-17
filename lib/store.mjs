/**
 * dsh-skills-engine · 受管技能存储层。
 *
 * 这一层只碰 $DSH_HOME/技能 和 $DSH_HOME/.dsh-skills-engine：
 *   - 不读、不写、不列原生技能目录；
 *   - 导入永远是「先写 staging，再整体换入目标目录」，避免半成品；
 *   - 删除按用户要求是永久删除（不是回收站）；
 *   - 覆盖安装会先校验全部文件，再删除旧技能，最后 rename 新目录。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { managedRoot, isValidSkillName, SKILL_NAME_RE } from './paths.mjs'
import { loadState, isEnabled, setEnabled, pruneState } from './state.mjs'
import { tryReadSkillFile, readSkillFile } from './frontmatter.mjs'

export const MAX_SKILL_MD_BYTES = 2 * 1024 * 1024
export const MAX_SKILL_FILES = 2000
export const MAX_SKILL_FILE_BYTES = 100 * 1024 * 1024
export const MAX_SKILL_TOTAL_BYTES = 100 * 1024 * 1024

export class SkillStoreError extends Error {
  constructor (message, code = 'SKILL_STORE_ERROR', statusCode = 400) {
    super(message)
    this.name = 'SkillStoreError'
    this.code = code
    this.statusCode = statusCode
  }
}

function rand () {
  return crypto.randomBytes(8).toString('hex')
}

function lstat (p) {
  try { return fs.lstatSync(p) } catch { return null }
}

function isDirectory (p) {
  const st = lstat(p)
  return !!st && st.isDirectory() && !st.isSymbolicLink()
}

function isInside (root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))
}

/** 建好全局受管目录；如果同名路径不是目录则报错，不碰其它目录。 */
export function ensureManagedRoot () {
  const root = managedRoot()
  fs.mkdirSync(root, { recursive: true })
  const st = lstat(root)
  if (!st || !st.isDirectory()) {
    throw new SkillStoreError(`受管技能目录不可用：${root}`, 'ROOT_UNAVAILABLE', 500)
  }
  return root
}

function findSkillFile (folder) {
  let entries
  try { entries = fs.readdirSync(folder, { withFileTypes: true }) } catch { return null }
  const lower = entries.filter(e => e.isFile() && e.name.toLowerCase() === 'skill.md')
  if (!lower.length) return null
  const exact = lower.find(e => e.name === 'SKILL.md')
  return path.join(folder, (exact || lower[0]).name)
}

function readSkillDir (folder, folderName) {
  const skillFile = findSkillFile(folder)
  if (!skillFile) return null
  const st = lstat(skillFile)
  if (!st || !st.isFile() || st.isSymbolicLink()) return null
  if (st.size > MAX_SKILL_MD_BYTES) {
    return { error: `SKILL.md 太大（${st.size} 字节，上限 ${MAX_SKILL_MD_BYTES} 字节）` }
  }
  let text
  try { text = fs.readFileSync(skillFile, 'utf8') } catch (e) {
    return { error: `读取 SKILL.md 失败：${e.message}` }
  }
  const parsed = tryReadSkillFile(text)
  if (!parsed) return { error: 'SKILL.md 的 YAML 里缺少有效的 name 和 description' }
  if (!isValidSkillName(parsed.name)) {
    return { error: `技能名称「${parsed.name}」不符合 kebab-case（只能使用小写字母、数字和连字符）` }
  }
  return {
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
    body: parsed.body,
    dir: folder,
    folder: folderName,
    skillFile,
    mtimeMs: st.mtimeMs,
  }
}

/**
 * 扫描受管目录。只返回合法的受管技能；同名只保留第一个（优先目录名等于技能名）。
 * 返回项带 enabled/pinned。
 */
export function scanManagedSkills () {
  const root = managedRoot()
  let entries
  try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return [] }
  const dirs = entries
    .filter(e => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.'))
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b))
  const found = []
  for (const folderName of dirs) {
    const skill = readSkillDir(path.join(root, folderName), folderName)
    if (!skill || skill.error) continue
    found.push(skill)
  }
  const state = loadState()
  const byName = new Map()
  for (const skill of found) {
    const prev = byName.get(skill.name)
    if (!prev) { byName.set(skill.name, skill); continue }
    // 目录名与技能名一致者优先，否则按目录名排序先到先得
    if (skill.folder === skill.name && prev.folder !== prev.name) byName.set(skill.name, skill)
  }
  return [...byName.values()]
    .map(s => ({ ...s, enabled: isEnabled(state, s.name), pinned: state.pinned.includes(s.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** 诊断受管目录里无法读取的文件夹，供「我的技能」显示原因。 */
export function scanManagedSkillProblems () {
  const root = managedRoot()
  let entries
  try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return [] }
  const skip = new Set(['node_modules', '__pycache__', '__MACOSX'])
  const problems = []
  const dirs = entries
    .filter(e => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.') && !skip.has(e.name))
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b))
  for (const folderName of dirs) {
    const skill = readSkillDir(path.join(root, folderName), folderName)
    if (!skill) problems.push({ folder: folderName, error: '缺少 SKILL.md' })
    else if (skill.error) problems.push({ folder: folderName, error: skill.error })
  }
  return problems
}

/** 按 YAML name 找到一个受管技能；找不到返回 undefined。 */
export function findManagedSkill (name) {
  if (!isValidSkillName(name)) return undefined
  return scanManagedSkills().find(s => s.name === name)
}

/**
 * 读取受管技能完整正文，供 provider.get 使用。
 * 若文件被改坏、改名、删除或禁用，返回 undefined。
 */
export function loadManagedSkill (name) {
  const info = findManagedSkill(name)
  if (!info || !info.enabled) return undefined
  const st = lstat(info.skillFile)
  if (!st || !st.isFile() || st.size > MAX_SKILL_MD_BYTES) return undefined
  let text
  try { text = fs.readFileSync(info.skillFile, 'utf8') } catch { return undefined }
  try {
    const parsed = readSkillFile(text)
    if (parsed.name !== name || !isValidSkillName(parsed.name)) return undefined
    return { ...info, ...parsed }
  } catch {
    return undefined
  }
}

/** 由文件 map 生成安全的 staging 目录；调用方负责 rename/settle。 */
function writeStaging (files) {
  const root = ensureManagedRoot()
  const staging = path.join(root, `.install-${rand()}`)
  fs.mkdirSync(staging, { recursive: false })
  let total = 0
  let count = 0
  try {
    for (const f of files) {
      const rel = String(f.path || '').replace(/\\/g, '/')
      if (!rel || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) {
        throw new SkillStoreError(`文件路径不合法：${rel}`, 'BAD_PATH')
      }
      const parts = rel.split('/')
      if (parts.some(p => !p || p === '.' || p === '..')) {
        throw new SkillStoreError(`文件路径不合法：${rel}`, 'BAD_PATH')
      }
      const dst = path.resolve(staging, rel)
      if (!isInside(staging, dst)) throw new SkillStoreError(`文件路径越界：${rel}`, 'BAD_PATH')
      const data = f.data
      if (!Buffer.isBuffer(data)) throw new SkillStoreError(`文件内容无效：${rel}`, 'BAD_FILE')
      if (data.length > MAX_SKILL_FILE_BYTES) throw new SkillStoreError(`文件太大：${rel}`, 'TOO_LARGE', 413)
      total += data.length
      count += 1
      if (count > MAX_SKILL_FILES) throw new SkillStoreError('技能文件数超过上限', 'TOO_MANY_FILES', 413)
      if (total > MAX_SKILL_TOTAL_BYTES) throw new SkillStoreError('技能总大小超过上限', 'TOO_LARGE', 413)
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      fs.writeFileSync(dst, data)
    }
    const skillFile = path.join(staging, 'SKILL.md')
    if (!fs.existsSync(skillFile)) throw new SkillStoreError('技能包缺少 SKILL.md', 'NO_SKILL_MD')
    return { staging, total, count }
  } catch (error) {
    try { fs.rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
    throw error
  }
}

/** 永久删除一个受管目录或文件；只接受真正的本次操作目标。 */
function removeDirOrFile (p) {
  const st = lstat(p)
  if (!st) return
  if (st.isDirectory()) fs.rmSync(p, { recursive: true, force: true })
  else fs.rmSync(p, { force: true })
}

/**
 * 安装一个已校验的技能包。
 * @param {{name:string, description:string, whenToUse?:string, files:{path:string,data:Buffer}[]}} pkg
 * @param {{overwrite?:boolean}} options
 */
export function installPackage (pkg, options = {}) {
  if (!pkg || !isValidSkillName(pkg.name)) {
    throw new SkillStoreError('技能名称不合法（需要 kebab-case）', 'INVALID_NAME')
  }
  const overwrite = options.overwrite === true
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
    throw new SkillStoreError('技能包为空', 'EMPTY_PACKAGE')
  }
  const root = ensureManagedRoot()
  const existing = findManagedSkill(pkg.name)
  const target = path.join(root, pkg.name)
  const targetStat = lstat(target)
  if (!overwrite && (existing || targetStat)) {
    const err = new SkillStoreError(`已存在同名技能「${pkg.name}」`, 'SKILL_EXISTS', 409)
    err.skillName = pkg.name
    throw err
  }
  // 目标目录名如果被另一个合法技能占用，不能靠“覆盖”误删它。
  if (targetStat && targetStat.isDirectory()) {
    const targetInfo = readSkillDir(target, pkg.name)
    if (targetInfo && !targetInfo.error && targetInfo.name !== pkg.name) {
      throw new SkillStoreError(
        `目标目录「${pkg.name}」已被技能「${targetInfo.name}」占用，请先处理该冲突`,
        'TARGET_OCCUPIED',
        409,
      )
    }
  }

  const { staging } = writeStaging(pkg.files)
  const backups = []
  let installed = false
  const backup = (original) => {
    const backupPath = path.join(root, `.replace-${rand()}`)
    fs.renameSync(original, backupPath)
    backups.push({ backup: backupPath, original })
  }
  try {
    const targetAbs = path.resolve(target)
    if (existing && fs.existsSync(existing.dir) && path.resolve(existing.dir) !== targetAbs) {
      backup(existing.dir)
    }
    if (fs.existsSync(target)) backup(target)
    fs.renameSync(staging, target)
    installed = true
  } catch (error) {
    // 换入失败：把刚挪走的旧目录放回原处，避免“旧技能被永久删掉但新技能也没装上”。
    if (!installed) {
      for (const item of backups.reverse()) {
        try {
          if (!fs.existsSync(item.original) && fs.existsSync(item.backup)) {
            fs.renameSync(item.backup, item.original)
          }
        } catch { /* best effort restore */ }
      }
    }
    try { fs.rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
    throw new SkillStoreError(`安装「${pkg.name}」失败：${error.message}`, 'INSTALL_FAILED', 500)
  }

  // 换入成功后再永久删除备份（用户确认删除/覆盖都是永久删除）。
  for (const item of backups) {
    try { removeDirOrFile(item.backup) } catch { /* 失败只留下隐藏临时目录，不影响新技能 */ }
  }
  try { setEnabled(pkg.name, true) } catch { /* 状态写入失败不否定已安装的技能 */ }
  return {
    name: pkg.name,
    description: pkg.description,
    whenToUse: pkg.whenToUse,
    path: target,
    updated: !!(existing || targetStat),
  }
}

/** 永久删除受管技能（只按 YAML name 找到受管目录；不碰原生）。 */
export function removeManagedSkill (name) {
  if (!isValidSkillName(name)) throw new SkillStoreError('技能名称不合法', 'INVALID_NAME')
  const root = ensureManagedRoot()
  const skill = findManagedSkill(name)
  if (!skill) throw new SkillStoreError(`技能不存在：${name}`, 'NOT_FOUND', 404)
  if (!isInside(root, skill.dir) || path.resolve(skill.dir) === path.resolve(root)) {
    throw new SkillStoreError('拒绝删除受管目录之外的内容', 'BAD_PATH', 400)
  }
  removeDirOrFile(skill.dir)
  const remaining = scanManagedSkills().map(s => s.name)
  pruneState(remaining)
  return { name, removed: true }
}

/** 生成用于写入的 SKILL.md（description 等用 YAML 双引号安全编码）。 */
export function buildSkillMarkdown ({ name, description, whenToUse, body }) {
  if (!isValidSkillName(name)) throw new SkillStoreError('技能名称不合法（需要 kebab-case）', 'INVALID_NAME')
  const desc = String(description || '').trim()
  if (!desc) throw new SkillStoreError('技能描述不能为空', 'MISSING_DESCRIPTION')
  const content = String(body || '').trim()
  if (!content) throw new SkillStoreError('技能正文不能为空', 'MISSING_CONTENT')
  const lines = ['---', `name: ${name}`, `description: ${JSON.stringify(desc)}`]
  if (whenToUse && String(whenToUse).trim()) lines.push(`whenToUse: ${JSON.stringify(String(whenToUse).trim())}`)
  lines.push('---', '', content, '')
  return lines.join('\n')
}