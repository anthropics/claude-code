import Access from '../access'
import type { Host } from '../host'
import Limits from '../limits'

/**
 * The tops of the Git repositories below a folder that is in none: first those
 * that hold the edited files, then those right inside the folder.
 *
 * Only a `.git` folder is looked for: `$.vcs.detect` runs other mods' hooks,
 * which may start a program, so it is left for the repository that is shown.
 *
 * @param engine the bound host's file calls
 * @param top the folder, with no slash at its end
 * @param edited the folders of edited files
 * @returns the tops, repeats among them
 */
export async function rootsBelowOf(
  engine: Pick<Host, 'stat' | 'listDir' | 'homeFolder' | 'after'>,
  top: string,
  edited: readonly string[],
): Promise<string[]> {
  const asked = new Map<string, Promise<string | null>>()

  /**
   * Windows paths come with either slash, and one repository must have one name.
   */
  const isWindows = /^(?:[a-z]:|\\\\)/i.test(top)
  const spelled = (path: string) =>
    isWindows ? path.replaceAll('/', '\\') : path

  function rootOf(folder: string): Promise<string | null> {
    const root = asked.get(folder) ?? search(folder)

    asked.set(folder, root)

    return root
  }

  async function search(folder: string): Promise<string | null> {
    const isBelow =
      folder.startsWith(top) && /^[\\/]/.test(folder.slice(top.length))

    if (!isBelow) {
      return null
    }

    const mark = await engine.stat(`${folder}/.git`).catch(() => null)

    return mark === null
      ? rootOf(folder.replace(/[\\/][^\\/]*$/, ''))
      : mark.kind === 'dir'
        ? folder
        : null
  }

  // In the home folder macOS asks the person before a program looks into some.
  const isHome = top === (await engine.homeFolder().catch(() => undefined))

  const entries = isHome
    ? []
    : await Access.withinTime(engine, engine.listDir(top || '/'), [])

  const inside = entries
    .filter(entry => entry.kind === 'dir' && !entry.name.startsWith('.'))
    .slice(0, Limits.MAX_SEARCHED_FOLDERS)
    .map(entry => `${top}/${entry.name}`)

  const roots = await Promise.all(
    [...edited, ...inside].map(folder =>
      Access.withinTime(engine, rootOf(spelled(folder)), null),
    ),
  )

  return roots.filter(root => root !== null)
}
