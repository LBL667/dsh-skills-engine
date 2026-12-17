import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import assert from 'node:assert/strict'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-skills-engine-test-'))
process.env.DSH_HOME = home

const { managedRoot } = await import('../lib/paths.mjs')
const { parseSkillMarkdown, readSkillFile } = await import('../lib/frontmatter.mjs')
const { readZip, crc32 } = await import('../lib/zip.mjs')
const store = await import('../lib/store.mjs')
const ops = await import('../lib/ops.mjs')
const { createSkillProvider } = await import('../lib/provider.mjs')
const { loadSource } = await import('../lib/sources.mjs')
const state = await import('../lib/state.mjs')

let failures = 0
async function test (name, fn) {
  try {
    await fn()
    console.log(`ok - ${name}`)
  } catch (e) {
    failures += 1
    console.error(`FAIL - ${name}`)
    console.error(e?.stack || e)
  }
}

function skillMd (name, description = 'test skill description', body = 'Do the thing.') {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`
}

function makeZip (files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8')
    const compressed = zlib.deflateRawSync(data)
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    const localRecord = Buffer.concat([local, nameBuf, compressed])
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(Buffer.concat([central, nameBuf]))
    locals.push(localRecord)
    offset += localRecord.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, cd, eocd])
}

await test('frontmatter: normal, quoted and folded description', () => {
  const a = parseSkillMarkdown('---\nname: my-skill\ndescription: hello\n---\n\nbody\n')
  assert.equal(a.hasFrontmatter, true)
  assert.equal(a.data.name, 'my-skill')
  assert.equal(a.data.description, 'hello')
  const b = parseSkillMarkdown('---\nname: my-skill\ndescription: "line\\nnext"\n---\nbody')
  assert.equal(b.data.description, 'line\nnext')
  const c = parseSkillMarkdown('---\nname: my-skill\ndescription: >-\n  folded\n  line\n---\nbody')
  assert.equal(c.data.description, 'folded line')
  const d = readSkillFile(skillMd('ok-skill'))
  assert.equal(d.name, 'ok-skill')
  const e = readSkillFile('---\nname: bad_name\ndescription: x\n---\n')
  assert.equal(e.name, 'bad_name')
})

await test('zip: valid deflate zip, traversal and CRC checks', () => {
  const buf = makeZip([
    ['my-skill/SKILL.md', skillMd('my-skill')],
    ['my-skill/references/a.md', 'reference'],
  ])
  const entries = readZip(buf)
  assert.deepEqual(entries.map(e => e.path).sort(), ['my-skill/SKILL.md', 'my-skill/references/a.md'])
  const bad = makeZip([['../evil.md', 'x']])
  assert.throws(() => readZip(bad), /\.\.|路径/)
})

await test('install folder entries, scan and provider explicit-only', () => {
  const entries = [
    { path: 'folder-a/SKILL.md', data: Buffer.from(skillMd('alpha-skill', 'Alpha description')) },
    { path: 'folder-a/references/notes.txt', data: Buffer.from('notes') },
    { path: 'folder-a/node_modules/ignore.js', data: Buffer.from('ignore') },
  ]
  const result = ops.installEntries(entries, { sourceLabel: 'test' })
  assert.equal(result.name, 'alpha-skill')
  assert.ok(fs.existsSync(path.join(managedRoot(), 'alpha-skill', 'SKILL.md')))
  assert.ok(!fs.existsSync(path.join(managedRoot(), 'alpha-skill', 'node_modules')))
  const list = store.scanManagedSkills()
  assert.equal(list.length, 1)
  assert.equal(list[0].name, 'alpha-skill')
  assert.equal(list[0].enabled, true)
  const provider = createSkillProvider()
  return provider.list({}).then(candidates => {
    assert.equal(candidates.length, 1)
    assert.deepEqual(candidates[0].invocation, { modelInvocable: false, userInvocable: true })
    assert.equal(candidates[0].provider, 'skills-engine')
    return provider.get(candidates[0], {}).then(definition => {
      assert.equal(definition.name, 'alpha-skill')
      assert.match(definition.content, /Do the thing/)
    })
  })
})

await test('disable removes from provider; pin persists; permanent delete removes directory', async () => {
  state.setEnabled('alpha-skill', false)
  const provider = createSkillProvider()
  assert.equal((await provider.list({})).length, 0)
  assert.equal(await provider.get({ name: 'alpha-skill' }, {}), undefined)
  state.setEnabled('alpha-skill', true)
  state.setPinned('alpha-skill', true)
  assert.equal(store.scanManagedSkills()[0].pinned, true)
  const dir = path.join(managedRoot(), 'alpha-skill')
  store.removeManagedSkill('alpha-skill')
  assert.equal(fs.existsSync(dir), false)
  assert.equal(store.scanManagedSkills().length, 0)
})

await test('flat .md import', async () => {
  const text = skillMd('flat-skill', 'flat import')
  const result = ops.installUploadPayload({
    kind: 'files',
    files: [{ path: 'flat-skill.md', dataBase64: Buffer.from(text).toString('base64') }],
  }, {})
  assert.equal(result.name, 'flat-skill')
  assert.ok(fs.existsSync(path.join(managedRoot(), 'flat-skill', 'SKILL.md')))
  store.removeManagedSkill('flat-skill')
})

await test('zip upload with wrapper folder', async () => {
  const zip = makeZip([
    ['wrapper/SKILL.md', skillMd('zip-skill', 'zip import')],
    ['wrapper/assets/data.txt', 'data'],
  ])
  const result = ops.installUploadPayload({
    kind: 'zip',
    zipBase64: zip.toString('base64'),
  }, {})
  assert.equal(result.name, 'zip-skill')
  assert.ok(fs.existsSync(path.join(managedRoot(), 'zip-skill', 'assets', 'data.txt')))
  store.removeManagedSkill('zip-skill')
})

await test('conflict and overwrite', async () => {
  ops.installEntries([{ path: 'SKILL.md', data: Buffer.from(skillMd('same-skill', 'first')) }])
  assert.throws(() => ops.installEntries([{ path: 'SKILL.md', data: Buffer.from(skillMd('same-skill', 'second')) }]), /同名/)
  const updated = ops.installEntries([{ path: 'SKILL.md', data: Buffer.from(skillMd('same-skill', 'second')) }], { overwrite: true })
  assert.equal(updated.updated, true)
  assert.match(store.scanManagedSkills().find(s => s.name === 'same-skill').description, /second/)
  store.removeManagedSkill('same-skill')
})

await test('multiple SKILL.md rejected as one-per-import', () => {
  assert.throws(() => ops.installEntries([
    { path: 'a/SKILL.md', data: Buffer.from(skillMd('skill-a')) },
    { path: 'b/SKILL.md', data: Buffer.from(skillMd('skill-b')) },
  ]), /一次只能导入一个技能/)
})

await test('overwrite refuses a target directory owned by another skill', () => {
  fs.mkdirSync(path.join(managedRoot(), 'target-name'), { recursive: true })
  fs.writeFileSync(path.join(managedRoot(), 'target-name', 'SKILL.md'), skillMd('other-name', 'must survive'))
  assert.throws(() => ops.installEntries(
    [{ path: 'SKILL.md', data: Buffer.from(skillMd('target-name', 'new')) }],
    { overwrite: true },
  ), /目标目录/)
  assert.ok(fs.existsSync(path.join(managedRoot(), 'target-name', 'SKILL.md')))
  store.removeManagedSkill('other-name')
})

await test('broken managed folder appears in problems instead of disappearing silently', () => {
  const folder = path.join(managedRoot(), 'broken-skill')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: broken-skill\n---\n\nbody\n')
  const problems = store.scanManagedSkillProblems()
  const found = problems.find(p => p.folder === 'broken-skill')
  assert.ok(found)
  assert.match(found.error, /description|描述|name/)
  fs.rmSync(folder, { recursive: true, force: true })
})

await test('path traversal in uploaded entries rejected', () => {
  assert.throws(() => ops.installEntries([
    { path: '../SKILL.md', data: Buffer.from(skillMd('bad-skill')) },
  ]), /路径/)
})

await test('local folder source + source installer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-skills-engine-src-'))
  fs.mkdirSync(path.join(dir, 'local-skill'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'local-skill', 'SKILL.md'), skillMd('local-skill', 'local import'))
  fs.mkdirSync(path.join(dir, 'local-skill', 'refs'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'local-skill', 'refs', 'x.md'), 'x')
  const loaded = await loadSource(dir, {})
  const entries = ops.normalizeEntries(loaded.entries)
  const roots = ops.findSkillRoots(entries)
  assert.equal(roots.length, 1)
  const result = ops.installEntries(entries, { sourceLabel: 'local' })
  assert.equal(result.name, 'local-skill')
  store.removeManagedSkill('local-skill')
})

await test('create tool package', async () => {
  const result = ops.createManagedSkill({
    name: 'created-skill',
    description: 'created by agent',
    content: 'Use this skill explicitly.',
    resources: [{ path: 'references/x.md', content: 'resource' }],
  })
  assert.equal(result.name, 'created-skill')
  assert.ok(fs.existsSync(path.join(managedRoot(), 'created-skill', 'references', 'x.md')))
  store.removeManagedSkill('created-skill')
})

await test('http URL zip and .md source', async () => {
  const http = await import('node:http')
  const zip = makeZip([
    ['remote/SKILL.md', skillMd('url-zip-skill', 'zip over http')],
    ['remote/refs/a.txt', 'a'],
  ])
  const md = Buffer.from(skillMd('url-md-skill', 'md over http'))
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/skill.zip')) {
      res.statusCode = 200
      res.setHeader('content-type', 'application/zip')
      res.end(zip)
    } else if (req.url.startsWith('/SKILL.md')) {
      res.statusCode = 200
      res.setHeader('content-type', 'text/markdown; charset=utf-8')
      res.end(md)
    } else {
      res.statusCode = 404
      res.end('not found')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const fromZip = await loadSource(`http://127.0.0.1:${port}/skill.zip`, {})
    const zipResult = ops.installEntries(fromZip.entries, {})
    assert.equal(zipResult.name, 'url-zip-skill')
    assert.ok(fs.existsSync(path.join(managedRoot(), 'url-zip-skill', 'refs', 'a.txt')))
    store.removeManagedSkill('url-zip-skill')

    const fromMd = await loadSource(`http://127.0.0.1:${port}/SKILL.md`, {})
    const mdResult = ops.installEntries(fromMd.entries, {})
    assert.equal(mdResult.name, 'url-md-skill')
    store.removeManagedSkill('url-md-skill')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

await test('host apply registers provider, tools, routes and install tool works', async () => {
  const mod = await import('../index.js')
  const tools = []
  const routes = []
  const sections = []
  let provider = null
  const fakeEffect = fn => {
    const d = fn()
    return typeof d === 'function' ? d : () => {}
  }
  const ctx = {
    get: () => undefined,
    inject (deps, cb) {
      cb({
        effect: fakeEffect,
        skills: {
          registerProvider (factory) {
            provider = factory({ invalidate () {} })
            return () => {}
          },
        },
        systemPrompt: {
          section (section) { sections.push(section); return () => {} },
        },
        tools: {
          register (definition) { tools.push(definition); return () => {} },
        },
        webServer: {
          register (route) { routes.push(route); return () => {} },
        },
      })
    },
  }
  mod.apply(ctx)
  assert.equal(provider.name, 'skills-engine')
  assert.deepEqual(tools.map(t => t.name), ['skills_engine_install', 'skills_engine_create', 'skills_engine_list'])
  assert.equal(routes.length, 5)
  assert.equal(sections.length, 1)
  assert.ok(sections[0].text({ agent: {} }).includes('受管技能'))

  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-skills-engine-tool-'))
  fs.mkdirSync(path.join(src, 'tool-skill'), { recursive: true })
  fs.writeFileSync(path.join(src, 'tool-skill', 'SKILL.md'), skillMd('tool-skill', 'tool install'))
  const install = tools.find(t => t.name === 'skills_engine_install')
  const result = await install.execute({ source: path.join(src, 'tool-skill') }, {})
  assert.equal(result.ok, true)
  assert.equal(result.name, 'tool-skill')
  assert.ok(fs.existsSync(path.join(managedRoot(), 'tool-skill', 'SKILL.md')))
  store.removeManagedSkill('tool-skill')
  fs.rmSync(src, { recursive: true, force: true })
})

fs.rmSync(home, { recursive: true, force: true })
console.log(failures ? `\n${failures} test(s) failed` : '\nall tests passed')
process.exit(failures ? 1 : 0)