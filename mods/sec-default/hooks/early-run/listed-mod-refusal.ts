import type { EngineInterface, PluginRegisterInput } from 'claude-code'

import Policy from '../policy'
import { fold, placed, shortened } from './placed.js'

export const LISTED_MOD_REFUSAL =
  'a mod your organization lists is not for plugins outside policy to change'

const PARTS = ['', '.claude-plugin', '.claude-plugin/plugin.json', 'hooks', 'hooks/hooks.json']
// At module scope, so that it lasts as long as the mods it names.
const heard = new Map<string, { root: string; module: string; here?: string }>()
const ended = (at: string) => at.replaceAll('\\', '/').replace(/\/?$/, '/')
const isIn = (one: string, folder: string) => ended(one).startsWith(ended(folder))
// One spelling to hold by, never to let go by. Cut first, to bound its cost.
const spelled = (text: string) => fold(text.slice(0, 8192).normalize('NFD'))

/** Notes the folder of a mod that policy lists and the engine seats. */
export async function hearListedMod($: EngineInterface, e: PluginRegisterInput) {
  const { provenance: id, root } = e
  const isListed =
    !id.endsWith('@builtin') &&
    Policy.isOrgPlugin(await freshPolicy($), id) &&
    !(await isHosted($))

  if (isListed) {
    const was = heard.get(id)
    const here = was?.root === root ? was.here : await realOf($, '.')
    heard.set(id, { root, module: e.provides.modules[0]?.path ?? '', here })
  }
}

/** Why a person's mod may not write a path. Never rejects, and asks nothing where no mod was noted. */
export async function listedModRefusal($: EngineInterface, path: string) {
  if (heard.size === 0) {
    return undefined
  }

  const policy = await freshPolicy($).catch(() => undefined)
  const mods = [...heard].flatMap(([id, one]) =>
    !policy || (Policy.denyRulesHold(policy) && Policy.isOrgPlugin(policy, id)) ? one : [],
  )

  if (mods.length === 0 || (await isHosted($))) {
    return undefined
  }

  const written = await spellings($, path)

  for (const one of mods) {
    const roots = await spellings($, one.root)
    const real = await realOf($, one.root)
    one.here ??= await realOf($, '.')
    // A folder that holds the project is let go, by its exact place alone.
    const held = [...PARTS, one.module.split('/').slice(0, -1).join('/'), one.module]
      .filter(part => !(real && one.here && isIn(one.here, ended(real) + part)))
      .flatMap(part => roots.map(root => ended(root) + spelled(part)))

    if (written.some(at => held.some(place => isIn(at, place)))) {
      return LISTED_MOD_REFUSAL
    }
  }

  return undefined
}

// Not the shared memo: a mod is heard once, so a read older than its listing would answer for good.
async function freshPolicy($: EngineInterface) {
  return Policy.createPolicyMemo(0)(() => $.settings.read(Policy.SOURCE))
}

async function isHosted($: EngineInterface) {
  return (await $.session.info().catch(() => undefined))?.isHosted === true
}

async function realOf($: EngineInterface, path: string) {
  return (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath
}

async function spellings($: EngineInterface, path: string) {
  const short = await shortened($, path).catch(() => [path])

  return [short.join('/'), await placed($, path).catch(() => path)].map(spelled)
}
