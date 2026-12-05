import type { EngineInterface } from 'claude-code'

import { configFolders, type FirstFolder } from '../early-run'
import { ON } from '../policy'

/**
 * Where a cloud session's own machine keeps a person's yes: a file beside the
 * plugins' stores. A yes is about a folder on one disk, so it ends with that disk.
 *
 * @param $ the calling hook's
 * @param first the config folder as it was first read
 * @param root the judged plugin's folder, which shows how this machine spells a path
 * @returns undefined anywhere else; rejects where that cannot be told
 */
export async function yesFileOf(
  $: EngineInterface,
  first: FirstFolder,
  root: string,
): Promise<string | undefined> {
  if (
    !ON.test((await $.env.get('CLAUDE_CODE_REMOTE')) ?? '') ||
    (await $.env.get('CLAUDE_CODE_ENVIRONMENT_KIND')) === 'bridge' ||
    (await $.session.info()).isHosted === true
  ) {
    return undefined
  }

  await configFolders($, first)

  // A relative one lies in the working directory, where Claude writes.
  const absolute = root.startsWith('/') ? /^\// : /^[a-z]:[/\\]/i

  if (!absolute.test(first.folder ?? '')) {
    throw new Error('no config folder')
  }

  return `${first.folder}/plugins/store/${$.plugin.name}@disk.json`
}
