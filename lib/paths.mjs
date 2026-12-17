/**
 * dsh-skills-engine · 共享常量与路径（host / lib 共用，纯 Node 内置模块）。
 *
 * 管理的技能目录是全局的：$DSH_HOME/技能（默认 C:\Users\LBL\.dsh\技能）。
 * 原生技能目录（$DSH_HOME/skills 等）不在这里，也永远不会被本插件读取、列出或改动。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const PLUGIN_NAME = 'dsh-skills-engine'
export const API_BASE = '/api/dsh-skills-engine'
export const SKILL_FOLDER_NAME = '技能'
export const SKILL_FOLDER_DISPLAY = '技能'
export const SKILL_SOURCE = 'skills-engine'
export const SKILL_PROVIDER_NAME = 'skills-engine'
export const SKILL_RANK = 50
export const CHIP_SOURCE = 'dsh-skills-engine'
export const STATE_DIR_NAME = '.dsh-skills-engine'

export function dshHome () {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

/** 全局受管技能目录：$DSH_HOME/技能 */
export function managedRoot () {
  return path.join(dshHome(), SKILL_FOLDER_NAME)
}

/** 插件自己的状态目录：$DSH_HOME/.dsh-skills-engine */
export function stateDir () {
  return path.join(dshHome(), STATE_DIR_NAME)
}

export function stateFile () {
  return path.join(stateDir(), 'state.json')
}

export function trashDir () {
  return path.join(stateDir(), 'trash')
}

/** 技能名规则与 DSH 原生一致：kebab-case */
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isValidSkillName (name) {
  return typeof name === 'string' && SKILL_NAME_RE.test(name)
}
