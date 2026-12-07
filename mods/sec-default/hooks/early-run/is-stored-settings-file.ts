import type { EngineInterface, Settings } from 'claude-code'

import Policy from '../policy'
import { configFolders, type FirstFolder } from './config-folders.js'
import { fold, placed, shortened } from './placed.js'

export const STORED = ['remote-settings.json'].map(fold)
const NO_RULE = [
  '$schema',
  'administratorPolicy',
  'managedSourcesBehavior',
  'managedTiers',
  'personWritablePolicy',
  'wslInheritsWindowsSettings',
]
const NONE_WHEN_EMPTY = [
  'blockedMarketplaces',
  'deniedMcpServers',
  'deniedModels',
  'hooks',
  'permissions',
]
const isEmpty = (value: unknown): boolean =>
  typeof value === 'object' && Object.keys(value ?? {}).length === 0
const isNoRule = ([key, value]: [string, unknown]): boolean =>
  NO_RULE.includes(key) ||
  (NONE_WHEN_EMPTY.includes(key)
    ? Object.values(Object(value)).every(isEmpty)
    : isEmpty(value) && !Array.isArray(value))
const startsIn = (folder: string): string[] =>
  STORED.flatMap(name =>
    ['.', '/'].map(end => fold(folder.replace(/\/?$/, '/')) + name + end),
  )

export async function isStoredHeld($: EngineInterface): Promise<boolean> {
  try {
    if ((await $.session.info()).isHosted === true) {
      return false
    }

    const read = await $.settings.read(Policy.SOURCE)
    const both: Settings[] = [read, Object(read.administratorPolicy)]

    return both.some(policy => !Object.entries(policy).every(isNoRule))
  } catch {
    return true
  }
}

/** A mod's file changes to an organization's saved settings are refused. */
export async function isStoredSettingsFile(
  $: EngineInterface,
  path: string,
  real: string,
  first: FirstFolder,
): Promise<boolean> {
  if (
    !STORED.some(name => fold(path + real).includes(name)) ||
    !(await isStoredHeld($))
  ) {
    return false
  }

  try {
    const parts = await shortened($, path)
    const [above = '', ...folders] = await Promise.all(
      [
        `${parts.slice(0, -1).join('/')}/`,
        ...(await configFolders($, first)),
      ].map(folder => placed($, folder)),
    )
    const own = above.replace(/\/?$/, '/') + parts.at(-1)

    return [real, own, `/${parts.join('/')}`]
      .map(one => fold(`${one}/`))
      .some(
        one =>
          startsIn('/.claude').some(start => one.includes(start)) ||
          folders.flatMap(startsIn).some(start => one.startsWith(start)),
      )
  } catch {
    return true
  }
}
