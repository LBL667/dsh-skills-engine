/**
 * dsh-skills-engine · 受管技能状态（$DSH_HOME/.dsh-skills-engine/state.json）。
 *
 * 只保存本插件自己管理的东西：{ enabled: { [name]: boolean }, pinned: string[] }。
 * 读写都容忍文件不存在 / 损坏：坏了就当默认状态，不让插件因此挂掉。
 */
import fs from 'node:fs'
import path from 'node:path'
import { stateDir, stateFile } from './paths.mjs'

const EMPTY = () => ({ enabled: {}, pinned: [] })

export function loadState () {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    const enabled = raw && typeof raw.enabled === 'object' && raw.enabled !== null && !Array.isArray(raw.enabled) ? raw.enabled : {}
    const pinned = Array.isArray(raw?.pinned) ? raw.pinned.filter(x => typeof x === 'string') : []
    return { enabled: { ...enabled }, pinned: [...new Set(pinned)] }
  } catch {
    return EMPTY()
  }
}

function saveState (state) {
  fs.mkdirSync(stateDir(), { recursive: true })
  const tmp = `${stateFile()}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  fs.renameSync(tmp, stateFile())
}

export function isEnabled (state, name) {
  // 默认启用：导入进来就是可用的；只有“我的技能”里关掉的才禁用
  return state.enabled?.[name] !== false
}

export function setEnabled (name, enabled) {
  const state = loadState()
  if (enabled) delete state.enabled[name]
  else state.enabled[name] = false
  saveState(state)
  return state
}

export function setPinned (name, pinned) {
  const state = loadState()
  const set = new Set(state.pinned)
  if (pinned) set.add(name)
  else set.delete(name)
  state.pinned = [...set]
  saveState(state)
  return state
}

export function pruneState (names) {
  // 技能被删除后清掉它的状态；pinned 保留顺序，过滤掉不存在的
  const keep = new Set(names)
  const state = loadState()
  let changed = false
  for (const key of Object.keys(state.enabled)) {
    if (!keep.has(key)) { delete state.enabled[key]; changed = true }
  }
  const pinned = state.pinned.filter(x => keep.has(x))
  if (pinned.length !== state.pinned.length) { state.pinned = pinned; changed = true }
  if (changed) saveState(state)
  return state
}

export function stateFilePath () {
  return stateFile()
}

export function stateDirPath () {
  return stateDir()
}

/** 供路由 / 诊断使用：state 文件的绝对路径 */
export function debugInfo () {
  return { stateFile: stateFile(), exists: fs.existsSync(stateFile()) }
}

export { path }
