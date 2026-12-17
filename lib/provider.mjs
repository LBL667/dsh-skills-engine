/**
 * dsh-skills-engine · 受管技能的 SkillProvider。
 *
 * 只读取 $DSH_HOME/技能。provider 注册在 DSH skill registry 的全局层：
 *   - 候选 skills 只有 enabled 的受管技能；
 *   - invocation 固定为 modelInvocable:false / userInvocable:true；
 *   - 因此模型不会自动调用，只有用户用 /name 显式引用时才会加载；
 *   - 不列原生技能，也不改原生 provider。
 */
import { scanManagedSkills, loadManagedSkill } from './store.mjs'
import { SKILL_PROVIDER_NAME, SKILL_SOURCE, SKILL_RANK } from './paths.mjs'

function candidateOf (skill) {
  return {
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
    invocation: { modelInvocable: false, userInvocable: true },
    source: SKILL_SOURCE,
    provider: SKILL_PROVIDER_NAME,
    rank: SKILL_RANK,
    locator: { name: skill.name, dir: skill.dir, file: skill.skillFile },
    path: skill.skillFile,
    resourceBase: { kind: 'directory', path: skill.dir },
  }
}

export function createSkillProvider () {
  return {
    name: SKILL_PROVIDER_NAME,
    async list (options = {}) {
      try {
        options.signal?.throwIfAborted?.()
        const skills = scanManagedSkills().filter(s => s.enabled)
        return skills.map(candidateOf)
      } catch {
        // provider 不能因为一个损坏目录拖垮整个 skill registry
        return []
      }
    },
    async get (candidate, options = {}) {
      try {
        options.signal?.throwIfAborted?.()
        if (!candidate || typeof candidate.name !== 'string') return undefined
        const skill = loadManagedSkill(candidate.name)
        if (!skill) return undefined
        return {
          name: skill.name,
          description: skill.description,
          ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
          invocation: { modelInvocable: false, userInvocable: true },
          source: SKILL_SOURCE,
          provider: SKILL_PROVIDER_NAME,
          path: skill.skillFile,
          resourceBase: { kind: 'directory', path: skill.dir },
          content: skill.body,
        }
      } catch {
        return undefined
      }
    },
  }
}