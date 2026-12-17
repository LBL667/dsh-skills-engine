/**
 * dsh-skills-engine · SKILL.md 前置信息解析（零依赖，Node 内置模块即可）。
 *
 * 只解析受管技能真正用得到的字段：name、description、whenToUse。
 * 支持：
 *   - 文件开头 `---` 包起来、结尾 `---` 或 `...` 的 YAML frontmatter；
 *   - `description: 一行`、`description: "带引号"`、`description: '单引号'`；
 *   - `description: >-` / `>` / `|` / `|-` 等多行 folding / literal 块；
 *   - 行内注释（引号外 ` #` 开始）、列表（读到就忽略，不参与校验）；
 *   - YAML 常见的 `\uFEFF` BOM 与 CRLF 换行。
 *
 * 解析失败会抛 SkillParseError，调用方决定跳过该技能还是提示用户。
 */

export class SkillParseError extends Error {
  constructor (message, code = 'SKILL_PARSE_ERROR') {
    super(message)
    this.name = 'SkillParseError'
    this.code = code
  }
}

function stripBom (text) {
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
}

function normalizeNewlines (text) {
  return text.replace(/\r\n?/g, '\n')
}

/** 把单个 YAML 标量（可带引号、注释）变成字符串 */
function parseScalar (raw) {
  let s = raw.trim()
  if (!s) return ''
  if (s[0] === '"' ) {
    // 双引号：读到未转义的闭合引号
    let out = ''
    let i = 1
    for (; i < s.length; i++) {
      const ch = s[i]
      if (ch === '\\' && i + 1 < s.length) {
        const next = s[i + 1]
        const map = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/', '0': '\0' }
        if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16))
          i += 5
          continue
        }
        out += map[next] ?? next
        i++
        continue
      }
      if (ch === '"') return out
      out += ch
    }
    return out
  }
  if (s[0] === "'") {
    let out = ''
    let i = 1
    for (; i < s.length; i++) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") { out += "'"; i++; continue }
        return out
      }
      out += s[i]
    }
    return out
  }
  // 普通标量：去掉行尾注释（“ #” 前至少一个空白；没有空白的 # 是内容）
  s = s.replace(/\s+#.*$/, '')
  return s.trim()
}

const BLOCK_INDICATOR = /^([>|])([+-]?)(\d?)[+-]?$/

/**
 * 从 frontmatter 行数组里读一个多行块（`key: >-` 这种）。
 * 块内容由比 key 更深的缩进决定；空行保留。返回 { value, next }。
 */
function readBlock (lines, start, parentIndent, style) {
  const collected = []
  let i = start
  let blockIndent = -1
  for (; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim() === '') { collected.push(''); continue }
    const indent = line.match(/^ */)[0].length
    if (indent <= parentIndent) break
    if (blockIndent === -1) blockIndent = indent
    collected.push(line.slice(Math.min(blockIndent, indent)))
  }
  // 块尾的空行不参与 folding，但会作为段落空行保留
  while (collected.length && collected[collected.length - 1] === '') collected.pop()
  let value
  if (style === '|') {
    value = collected.join('\n')
  } else {
    // folding：单个换行 → 空格；空行 → 换行；缩进更多的行保持字面（简化处理）
    let out = ''
    for (let k = 0; k < collected.length; k++) {
      const line = collected[k]
      if (line === '') {
        // 空行：一个段落分隔；连续空行合并成同样数量的换行
        out = out.replace(/ +$/, '')
        out += '\n'
        continue
      }
      if (out !== '' && !out.endsWith('\n')) out += ' '
      out += line
    }
    value = out
  }
  return { value: value.trim(), next: i }
}

/**
 * 解析一段 frontmatter 文本。返回普通对象；不认识的键直接忽略。
 * 只对 name / description / whenToUse 做标量解析；遇到列表、嵌套映射时跳过其内容。
 */
function parseFrontmatter (frontmatterText) {
  const lines = frontmatterText.split('\n')
  const data = {}
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || /^\s*#/.test(line)) continue
    // 顶层键（不缩进）；嵌套内容一律跳过
    const m = /^([A-Za-z0-9_][A-Za-z0-9_-]*)\s*:(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]
    const rest = m[2]
    if (!['name', 'description', 'whenToUse', 'when-to-use'].includes(key)) continue
    const restTrim = rest.trim()
    const block = BLOCK_INDICATOR.exec(restTrim)
    if (block) {
      const res = readBlock(lines, i + 1, 0, block[1])
      data[key] = res.value
      i = res.next - 1
      continue
    }
    if (restTrim === '') {
      // 值在下一行（多行普通标量），或这是空值
      let j = i + 1
      const parts = []
      while (j < lines.length) {
        const l = lines[j]
        if (l.trim() === '') { parts.push(''); j++; continue }
        if (!/^\s+/.test(l)) break
        // 若下一层是列表或映射，不用它充当标量
        if (/^\s*-\s/.test(l) || /^\s*[A-Za-z0-9_][A-Za-z0-9_-]*\s*:/.test(l)) break
        parts.push(l.trim())
        j++
      }
      data[key] = parts.join(' ').trim()
      i = j - 1
      continue
    }
    data[key] = parseScalar(rest)
  }
  return data
}

/**
 * 解析 SKILL.md 文本。
 * @param {string} text 文件全文
 * @returns {{ data: Record<string,string>, body: string, hasFrontmatter: boolean }}
 */
export function parseSkillMarkdown (text) {
  if (typeof text !== 'string') throw new SkillParseError('文件内容不是文本')
  const src = normalizeNewlines(stripBom(text))
  if (!src.startsWith('---\n')) {
    // 兼容第一行正好是 `---` 且后面紧跟换行的情况已由 startsWith 覆盖；这里再兜底 `---` 结尾不跟换行
    throw new SkillParseError('缺少 YAML frontmatter：文件第一行必须是 `---`', 'NO_FRONTMATTER')
  }
  const lines = src.split('\n')
  let close = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---' || lines[i] === '...') { close = i; break }
  }
  if (close < 0) throw new SkillParseError('YAML frontmatter 没有闭合：缺少结尾的 `---`', 'NO_CLOSING_FRONTMATTER')
  const frontmatterText = lines.slice(1, close).join('\n')
  const data = parseFrontmatter(frontmatterText)
  const body = lines.slice(close + 1).join('\n').replace(/^\n+/, '').trim()
  return { data, body, hasFrontmatter: true }
}

/**
 * 解析并校验一个 SKILL.md：必须带 YAML frontmatter，且 name / description 非空。
 * @param {string} text
 * @returns {{ name: string, description: string, whenToUse?: string, body: string, metadata: Record<string, unknown> }}
 */
export function readSkillFile (text) {
  const parsed = parseSkillMarkdown(text)
  const name = typeof parsed.data.name === 'string' ? parsed.data.name.trim() : ''
  const description = typeof parsed.data.description === 'string' ? parsed.data.description.trim() : ''
  const whenToUseRaw = parsed.data.whenToUse ?? parsed.data['when-to-use']
  const whenToUse = typeof whenToUseRaw === 'string' && whenToUseRaw.trim() ? whenToUseRaw.trim() : undefined
  if (!name) throw new SkillParseError('YAML 里缺少技能名称（name）', 'MISSING_NAME')
  if (!description) throw new SkillParseError('YAML 里缺少技能描述（description）', 'MISSING_DESCRIPTION')
  return {
    name,
    description,
    ...(whenToUse ? { whenToUse } : {}),
    body: parsed.body,
    metadata: { ...parsed.data },
  }
}

/**
 * 只读 frontmatter，用于列目录时尽量少读文件；解析失败返回 null。
 */
export function tryReadSkillFile (text) {
  try {
    const parsed = parseSkillMarkdown(text)
    const name = typeof parsed.data.name === 'string' ? parsed.data.name.trim() : ''
    const description = typeof parsed.data.description === 'string' ? parsed.data.description.trim() : ''
    if (!name || !description) return null
    const whenToUseRaw = parsed.data.whenToUse ?? parsed.data['when-to-use']
    return {
      name,
      description,
      ...(typeof whenToUseRaw === 'string' && whenToUseRaw.trim() ? { whenToUse: whenToUseRaw.trim() } : {}),
      body: parsed.body,
    }
  } catch {
    return null
  }
}

/**
 * 给 AGENT / 人类看的“写成 SKILL.md”模板。
 */
export function skillMarkdownTemplate ({ name = 'my-skill', description = '一句话说明这个技能做什么、什么时候用', body = '在这里写给模型的操作说明。' } = {}) {
  return [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    '---',
    '',
    body,
    '',
  ].join('\n')
}
