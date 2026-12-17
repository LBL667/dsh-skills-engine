/**
 * dsh-skills-engine · Host 半边
 *
 * 输入框「技能」按钮、受管技能目录、导入/管理 API、Agent 安装/创建工具。
 *
 * 设计原则：
 *   - 受管目录：$DSH_HOME/技能（全局），只由本插件读写；
 *   - 原生技能目录：不列、不移动、不修改；
 *   - 受管技能通过 skill provider 的 modelInvocable:false / userInvocable:true
 *     变成“只能被用户显式引用”的技能；
 *   - 零第三方依赖。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

import {
  API_BASE, managedRoot, stateDir, isValidSkillName, CHIP_SOURCE, SKILL_PROVIDER_NAME,
} from './lib/paths.mjs'
import {
  ensureManagedRoot, scanManagedSkills, scanManagedSkillProblems, findManagedSkill, removeManagedSkill, installPackage,
  SkillStoreError,
} from './lib/store.mjs'
import {
  prepareUploadPayload, prepareCreatePackage, normalizeEntries, findSkillRoots, preparePackage,
  ImportError,
} from './lib/ops.mjs'
import { loadSource, SourceError } from './lib/sources.mjs'
import { createSkillProvider } from './lib/provider.mjs'
import { setEnabled, setPinned } from './lib/state.mjs'

export const name = 'dsh-skills-engine'

const BODY_LIMIT = 180 * 1024 * 1024

const SYSTEM_PROMPT = [
  '受管技能（dsh-skills-engine）——这些是用户自己的自定义技能，和 DSH 原生技能不是一套东西：',
  '- 受管技能存放在全局目录 `~/.dsh/技能`，会出现在输入框「技能」下拉和「我的技能」中。原生技能目录（`~/.dsh/skills`、`~/.agents/skills`、项目 `.dsh/skills` 等）不要列、不要移动、不要修改；本插件只管理 `~/.dsh/技能`。',
  '- 受管技能对模型不可自动调用：只有用户在输入框明确引用（从「技能」下拉点选后插入技能标签，或在消息里写 `/技能名`）时，运行时才会注入技能正文。不要把受管技能当成可以自动加载的能力；也不要用原生 `skill` 工具尝试加载它们。',
  '- 如果用户口头说想用某个自定义技能、但当前消息里没有显式引用它，提醒用户先点输入框的「技能」按钮选择该技能（或输入 `/技能名`）；不要自己假装已经加载。',
  '- 用户要求安装技能（例如给一个 GitHub 仓库/子目录、ZIP、SKILL.md、本地文件夹/文件）时，调用 `skills_engine_install`；用户要求创建技能时，调用 `skills_engine_create`；要查看已安装受管技能时调用 `skills_engine_list`。不要把这些文件写到原生技能目录。',
  '- 安装/创建成功后，技能立即出现在「技能」下拉和「我的技能」中；告诉用户点选技能标签即可使用。不要声称这些技能会自动触发。',
].join('\n')

function jsonSafe (value) {
  return JSON.parse(JSON.stringify(value, (_k, v) => v === undefined ? undefined : v))
}

function logError (error) {
  try {
    const file = path.join(stateDir(), 'error.log')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${new Date().toISOString()} ${error?.stack ?? error}\n`)
  } catch { /* 日志失败不影响主流程 */ }
}

class HttpError extends Error {
  constructor (message, statusCode = 400, code = 'BAD_REQUEST') {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

function sendJson (res, status, body) {
  try {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(body))
  } catch { /* client may have disconnected */ }
}

function readJsonBody (req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', chunk => {
      size += chunk.length
      if (size > BODY_LIMIT) { tooLarge = true; return }
      if (!tooLarge) chunks.push(chunk)
    })
    req.on('error', error => reject(new HttpError(`读取请求失败：${error.message}`, 400)))
    req.on('end', () => {
      if (tooLarge) { reject(new HttpError('上传内容太大', 413, 'TOO_LARGE')); return }
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw.trim()) { resolve({}); return }
      try {
        const value = JSON.parse(raw)
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
          reject(new HttpError('请求体必须是 JSON 对象', 400))
          return
        }
        resolve(value)
      } catch (e) {
        reject(new HttpError(`请求体不是有效 JSON：${e.message}`, 400, 'BAD_JSON'))
      }
    })
  })
}

function methodNotAllowed (res) {
  sendJson(res, 405, { ok: false, error: 'Method not allowed' })
}

function errorResponse (res, error) {
  if (error instanceof HttpError || error instanceof ImportError || error instanceof SkillStoreError || error instanceof SourceError) {
    sendJson(res, error.statusCode || error.status || 400, {
      ok: false,
      code: error.code,
      error: error.message,
      ...(error.skillName ? { name: error.skillName } : {}),
    })
    return
  }
  logError(error)
  sendJson(res, 500, { ok: false, code: 'INTERNAL', error: error.message || '内部错误' })
}

function publicSkill (skill) {
  return {
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
    enabled: skill.enabled,
    pinned: skill.pinned,
    folder: skill.folder,
    updatedAt: skill.mtimeMs,
  }
}

function toolResult (value) {
  return jsonSafe(value)
}

export function apply (ctx) {
  try {
    fs.mkdirSync(managedRoot(), { recursive: true })
  } catch (e) {
    logError(e)
  }

  let invalidateSkills = () => {}
  const notifySkillsChanged = () => {
    try { invalidateSkills() } catch { /* provider may be absent */ }
  }

  /**
   * 用户确认过的规则：受管技能与原生技能同名时拒绝导入，提示改名。
   * 只读取 skill registry 的摘要做重名检查，不在 UI 展示原生技能，也不修改它。
   */
  const assertNameAvailable = async (name, agent, cwd, sessionId) => {
    const skillsService = ctx.get('skills')
    if (!skillsService || typeof skillsService.list !== 'function') return
    const agents = ctx.get('agents')
    const scopes = []
    let scope = agent
    if (!scope && sessionId && typeof agents?.get === 'function') {
      try { scope = agents.get(sessionId) } catch { scope = undefined }
    }
    if (scope) scopes.push(scope)
    else if (typeof agents?.list === 'function') {
      try { scopes.push(...agents.list()) } catch { /* ignore */ }
    }
    const seen = new Set()
    for (const s of scopes) {
      if (!s || seen.has(s)) continue
      seen.add(s)
      let list
      try {
        list = await skillsService.list({ scope: s, ...(cwd ? { cwd } : {}) })
      } catch (e) {
        // 不能确认是否撞原生技能时拒绝导入，避免错误地放行。
        throw new SkillStoreError(
          `无法确认技能名是否与原生技能冲突，请稍后重试：${e.message}`,
          'NATIVE_CHECK_FAILED',
          503,
        )
      }
      const collision = Array.isArray(list)
        ? list.find(item => item && item.name === name && item.provider !== SKILL_PROVIDER_NAME)
        : undefined
      if (collision) {
        const err = new SkillStoreError(`技能名「${name}」已被原生技能使用，请换一个名称后再导入`, 'NATIVE_NAME_CONFLICT', 409)
        err.skillName = name
        throw err
      }
    }
  }

  // 受管 skill provider（全局层）。只扫描受管目录，不碰原生技能。
  ctx.inject(['skills'], (sub) => {
    sub.effect(() => {
      let control = null
      let dispose = null
      try {
        dispose = sub.skills.registerProvider((c) => {
          control = c
          return createSkillProvider()
        })
      } catch (e) {
        logError(e)
        return () => {}
      }
      invalidateSkills = () => {
        try { control?.invalidate() } catch { /* ignore */ }
      }
      return () => {
        invalidateSkills = () => {}
        try { dispose?.() } catch { /* ignore */ }
      }
    }, 'dsh-skills-engine: skill provider')
  })

  // 系统提示：告诉模型如何管理受管技能、显式引用规则、不要碰原生技能。
  ctx.inject(['systemPrompt'], (sctx) => {
    sctx.effect(() => sctx.systemPrompt.section({
      name: 'dsh-skills-engine',
      order: 215,
      text: (assembly) => assembly?.agent ? SYSTEM_PROMPT : '',
    }), 'dsh-skills-engine: system prompt')
  })

  // ---------------- Agent tools ----------------
  const resolveCwd = async (exec) => {
    const wd = ctx.get('workingDirectory')
    if (wd && exec?.agent) {
      try { return await wd.ensure(exec.agent, exec.signal) } catch { /* fall through */ }
    }
    return wd?.defaultDirectory || process.cwd()
  }

  const resolveSource = (raw, cwd) => {
    const source = String(raw || '').trim()
    if (!source) return source
    if (/^https?:\/\//i.test(source)) return source
    const expanded = source === '~' || source.startsWith('~/') || source.startsWith('~\\')
      ? path.join(os.homedir(), source.slice(2))
      : source
    const local = path.isAbsolute(expanded) ? expanded : path.resolve(cwd, expanded)
    if (fs.existsSync(local)) return local
    // GitHub owner/repo 简写：本地不存在时交给 sources 解释成 GitHub
    if (/^[\w.-]+\/[\w.-]+$/.test(source) && !/^[A-Za-z]:/.test(source)) return source
    return local
  }

  const installDefinition = {
    name: 'skills_engine_install',
    description: [
      '把技能安装到用户的受管技能目录 ~/.dsh/技能（会立即出现在输入框「技能」下拉和「我的技能」中）。',
      '支持 GitHub 仓库/子目录 URL、直接 ZIP URL、直接 .md/SKILL.md URL、本地文件夹、本地 .zip、本地 .md。',
      '一次只安装一个技能；仓库/压缩包里有多个 SKILL.md 时，用 subpath 指定要安装的子目录。',
      '目标技能必须包含合法 SKILL.md（YAML name 为 kebab-case、description 非空）。默认不覆盖同名技能；只有用户明确要求更新时才传 overwrite:true。',
      '不要写入 ~/.dsh/skills 或任何原生技能目录；也不要把原生技能复制进受管目录。',
      '安装后技能只会在用户显式引用时加载（模型不会自动调用），告诉用户到「技能」下拉里点选它。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        source: { type: 'string', description: '必填。GitHub 仓库/子目录 URL、ZIP URL、SKILL.md/.md URL，或本地文件夹/zip/md 路径' },
        subpath: { type: 'string', description: '可选。来源里包含多个技能时，指定其中一个技能所在的相对子目录（或技能文件夹名）' },
        overwrite: { type: 'boolean', description: '可选。同名受管技能已存在时是否覆盖；默认 false' },
      },
      required: ['source'],
    },
    output: {
      schema: { type: 'object', description: '安装结果' },
      render (_args, value) { return [{ type: 'text', text: value.text || '技能安装完成' }] },
    },
    timeoutMs: 180000,
    isConcurrencySafe: () => false,
    async execute (args, exec) {
      const sourceRaw = typeof args?.source === 'string' ? args.source.trim() : ''
      if (!sourceRaw) throw new Error('缺少 source：请提供 GitHub 仓库/URL，或本地文件夹/zip/md 路径')
      const cwd = await resolveCwd(exec)
      const source = resolveSource(sourceRaw, cwd)
      const subpath = typeof args?.subpath === 'string' && args.subpath.trim() ? args.subpath.trim() : undefined
      try {
        const loaded = await loadSource(source, { subpath, signal: exec?.signal })
        const entries = normalizeEntries(loaded.entries)
        const roots = findSkillRoots(entries)
        if (roots.length > 1) {
          const list = roots.map(r => r || '.').join('、')
          throw new Error(`来源里发现多个技能：${list}。请用 subpath 指定要安装的其中一个技能目录。`)
        }
        if (roots.length === 0) throw new Error('来源里没有找到 SKILL.md：需要包含 SKILL.md 的技能文件夹或压缩包')
        const pkg = preparePackage(entries, { allowFlatMd: false, sourceLabel: '安装来源' })
        await assertNameAvailable(pkg.name, exec?.agent, cwd)
        const result = installPackage(pkg, { overwrite: args?.overwrite === true })
        notifySkillsChanged()
        const text = [
          `已${result.updated ? '更新' : '安装'}受管技能「${result.name}」到 ${result.path}。`,
          `它已经出现在输入框「技能」下拉和「我的技能」中；用户点选它（或输入 /${result.name}）后才会加载，模型不会自动调用。`,
        ].join('\n')
        return toolResult({
          ok: true,
          name: result.name,
          description: result.description,
          path: result.path,
          updated: result.updated,
          text,
        })
      } catch (e) {
        if (e instanceof SourceError || e instanceof ImportError || e instanceof SkillStoreError) {
          throw new Error(e.message)
        }
        throw e
      }
    },
  }

  const createDefinition = {
    name: 'skills_engine_create',
    description: [
      '直接在用户的受管技能目录 ~/.dsh/技能 中创建一个新技能（会立即出现在「技能」下拉和「我的技能」中）。',
      '用于用户让你编写/保存一个自定义技能时。不要使用原生技能目录；不要创建到 ~/.dsh/skills 或项目 .dsh/skills。',
      '技能是显式引用型：创建后只有用户点选技能标签或输入 /技能名 才会加载，模型不会自动调用。',
      '资源文件（references/scripts 等）只支持文本内容；二进制资源建议先把文件夹放到工作区，再用 skills_engine_install 安装。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '技能名，kebab-case（小写字母、数字、连字符）' },
        description: { type: 'string', description: '一句话说明技能做什么、什么时候用（YAML description）' },
        content: { type: 'string', description: '技能正文 Markdown（不包含 frontmatter）' },
        whenToUse: { type: 'string', description: '可选。更细的使用时机说明' },
        resources: {
          type: 'array',
          description: '可选。附带的文本资源',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '相对技能目录的路径，如 references/guide.md' },
              content: { type: 'string', description: '文件文本内容' },
            },
            required: ['path', 'content'],
          },
        },
        overwrite: { type: 'boolean', description: '可选。同名技能存在时是否覆盖；默认 false' },
      },
      required: ['name', 'description', 'content'],
    },
    output: {
      schema: { type: 'object', description: '创建结果' },
      render (_args, value) { return [{ type: 'text', text: value.text || '技能创建完成' }] },
    },
    timeoutMs: 60000,
    isConcurrencySafe: () => false,
    async execute (args, exec) {
      try {
        const cwd = await resolveCwd(exec)
        const pkg = prepareCreatePackage({
          name: args?.name,
          description: args?.description,
          content: args?.content,
          whenToUse: args?.whenToUse,
          resources: args?.resources,
        })
        await assertNameAvailable(pkg.name, exec?.agent, cwd)
        const result = installPackage(pkg, { overwrite: args?.overwrite === true })
        notifySkillsChanged()
        const text = [
          `已${result.updated ? '更新' : '创建'}受管技能「${result.name}」，保存在 ${result.path}。`,
          `它已经出现在输入框「技能」下拉和「我的技能」中；用户点选它（或输入 /${result.name}）后才会加载，模型不会自动调用。`,
        ].join('\n')
        return toolResult({ ok: true, ...result, text })
      } catch (e) {
        if (e instanceof ImportError || e instanceof SkillStoreError) throw new Error(e.message)
        throw e
      }
    },
  }

  const listDefinition = {
    name: 'skills_engine_list',
    description: '列出用户的受管技能（~/.dsh/技能），包含名称、描述、是否启用、是否钉选。不会返回原生技能。',
    parameters: { type: 'object', properties: {} },
    output: {
      schema: { type: 'object', description: '受管技能列表' },
      render (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    timeoutMs: 30000,
    isConcurrencySafe: () => true,
    async execute () {
      const skills = scanManagedSkills()
      const lines = [`受管技能 ${skills.length} 个（目录：${managedRoot()}）`]
      if (!skills.length) lines.push('（还没有自定义技能）')
      for (const skill of skills) {
        const flags = `${skill.enabled ? '已启用' : '已停用'}${skill.pinned ? ' · 已钉选' : ''}`
        lines.push(`- ${skill.name}｜${skill.description}（${flags}）`)
      }
      return toolResult({ ok: true, skills: skills.map(publicSkill), text: lines.join('\n') })
    },
  }

  ctx.inject(['tools'], (tctx) => {
    for (const [definition, label] of [
      [installDefinition, 'dsh-skills-engine: install tool'],
      [createDefinition, 'dsh-skills-engine: create tool'],
      [listDefinition, 'dsh-skills-engine: list tool'],
    ]) {
      tctx.effect(() => tctx.tools.register(definition), label)
    }
  })

  // ---------------- HTTP API ----------------
  ctx.inject(['webServer'], (wctx) => {
    const ws = wctx.webServer

    wctx.effect(() => ws.register({
      kind: 'exact',
      path: `${API_BASE}/skills`,
      handler: (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          ensureManagedRoot()
          const skills = scanManagedSkills()
          sendJson(res, 200, {
            ok: true,
            root: managedRoot(),
            skills: skills.map(publicSkill),
            problems: scanManagedSkillProblems(),
          })
        } catch (e) {
          errorResponse(res, e)
        }
      },
    }), 'dsh-skills-engine: list route')

    wctx.effect(() => ws.register({
      kind: 'exact',
      path: `${API_BASE}/import`,
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readJsonBody(req)
          const pkg = prepareUploadPayload(body)
          const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
          await assertNameAvailable(pkg.name, null, undefined, sessionId)
          const installed = installPackage(pkg, { overwrite: body.overwrite === true })
          notifySkillsChanged()
          sendJson(res, 200, {
            ok: true,
            installed: [{
              name: installed.name,
              description: installed.description,
              updated: installed.updated,
              path: installed.path,
            }],
            errors: [],
          })
        } catch (e) {
          errorResponse(res, e)
        }
      },
    }), 'dsh-skills-engine: import route')

    wctx.effect(() => ws.register({
      kind: 'exact',
      path: `${API_BASE}/toggle`,
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readJsonBody(req)
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!isValidSkillName(name)) throw new HttpError('技能名称不合法', 400, 'INVALID_NAME')
          if (!findManagedSkill(name)) throw new HttpError(`技能不存在：${name}`, 404, 'NOT_FOUND')
          const enabled = body.enabled !== false
          setEnabled(name, enabled)
          notifySkillsChanged()
          sendJson(res, 200, { ok: true, name, enabled })
        } catch (e) {
          errorResponse(res, e)
        }
      },
    }), 'dsh-skills-engine: toggle route')

    wctx.effect(() => ws.register({
      kind: 'exact',
      path: `${API_BASE}/pin`,
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readJsonBody(req)
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!isValidSkillName(name)) throw new HttpError('技能名称不合法', 400, 'INVALID_NAME')
          if (!findManagedSkill(name)) throw new HttpError(`技能不存在：${name}`, 404, 'NOT_FOUND')
          const pinned = body.pinned === true
          setPinned(name, pinned)
          sendJson(res, 200, { ok: true, name, pinned })
        } catch (e) {
          errorResponse(res, e)
        }
      },
    }), 'dsh-skills-engine: pin route')

    wctx.effect(() => ws.register({
      kind: 'exact',
      path: `${API_BASE}/delete`,
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readJsonBody(req)
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!isValidSkillName(name)) throw new HttpError('技能名称不合法', 400, 'INVALID_NAME')
          const removed = removeManagedSkill(name)
          notifySkillsChanged()
          sendJson(res, 200, { ok: true, name: removed.name, removed: true })
        } catch (e) {
          errorResponse(res, e)
        }
      },
    }), 'dsh-skills-engine: delete route')
  })
}