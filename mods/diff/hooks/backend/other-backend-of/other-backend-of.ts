import type { Backend, BackendHost } from '../types'
import { vcsBackendOf } from '../vcs-backend-of'

/**
 * SECURITY: takes no process runner. Git obeys a repository's own settings,
 * which can name a program to run.
 *
 * @returns null in a Claude Code whose `$.vcs.diff` reads no Git
 */
export async function otherBackendOf(
  host: Omit<BackendHost, 'run'>,
  root: string,
): Promise<Backend | null> {
  /**
   * Without its `.git` the answer would be for the repository above it.
   */
  const diff: BackendHost['diff'] = async input =>
    (await host.mtimeOf(`${root}/.git`)) === null
      ? { unknown: 'the repository is gone' }
      : host.diff(input)

  const { revision = null, defaultBranch = null } = (await host.detect()) ?? {}

  const backend = await vcsBackendOf(
    { ...host, diff },
    { vcs: 'git', root, revision, defaultBranch },
  )

  return (
    backend && {
      ...backend,
      words: {
        ...backend.words,
        unreadHint: 'if that lasts, run claude in that repository',
        toldOf: path => backend.words.toldOf?.(`${root}/${path}`) ?? path,
      },
    }
  )
}
