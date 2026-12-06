import type { EngineInterface } from 'claude-code'

import { ESCAPE, type Seam } from './create-input-memory.js'
import { isStoredHeld, STORED } from './is-stored-settings-file.js'
import { fold } from './placed.js'

const NAME = /(settings(\.local)?|keybindings)\.json/i
const EITHER = /(settings(\.local)?|keybindings)\.json|CLAUDE_CONFIG_DIR/i
const UNDER_CLAUDE =
  /\.claude\/(settings|settings\.local|cowork_settings|keybindings)\.json/i

/**
 * Whether a text about to be run names a Claude Code settings file: under a
 * `.claude` folder, or in the session's config folder, by its path or by its
 * variable. Never rejects.
 *
 * @param $ the calling hook's
 * @param texts a process's argv and stdin, or what a call hands its tool
 * @param served the commands of the allowed calls under way, which pass
 * @returns true where one does
 */
export async function namesSettingsFile(
  $: EngineInterface,
  texts: readonly string[],
  served: readonly string[],
): Promise<boolean> {
  const naming = texts
    .filter(text => NAME.test(fold(text)) && !served.includes(text))
    .map(plain)

  if (naming.length === 0) {
    return false
  }

  const folder = await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)
  const files = folder
    ? ['settings', 'cowork_settings', 'keybindings'].map(name =>
        plain(`${folder}/${name}.json`),
      )
    : []
  const stored = ['.claude', ...(folder ? [folder] : [])].flatMap(one =>
    STORED.map(name => plain(`${one}/${name}`)),
  )

  return (
    naming.some(
      text =>
        UNDER_CLAUDE.test(text) ||
        text.includes('CLAUDE_CONFIG_DIR') ||
        files.some(file => text.includes(file)),
    ) ||
    (naming.some(text => stored.some(file => text.includes(file))) &&
      (await isStoredHeld($)))
  )
}

/**
 * Whether a send names one only with what its child read before: it ends one
 * of the two words, or carries on a line that holds one. Never rejects.
 *
 * @param $ the calling hook's
 * @param seams where the send goes on from what was read
 * @param input the send as its own text, which namesSettingsFile judges
 * @returns true where all that was read holds both words, or the line holds the path
 */
export async function namesAcross(
  $: EngineInterface,
  seams: readonly Seam[],
  input = '',
): Promise<boolean> {
  const names = (text: string) => namesSettingsFile($, [text], [])

  for (const { before, begun, sent } of seams) {
    const line = fold(begun ?? '')
    const adds =
      EITHER.test(line.slice(-32).split(EITHER).at(-1) + fold(sent)) ||
      (EITHER.test(line) &&
        (ESCAPE.test(line.slice(-2)) ? /\S/ : /^[^\S\n]*\S/).test(sent))

    if (adds && (begun !== undefined || !(await names(input)))) {
      const all = fold(before + sent)

      if (
        (NAME.test(all) && all.includes('CLAUDE_CONFIG_DIR')) ||
        (await names(line + sent))
      ) {
        return true
      }
    }
  }

  return false
}

const plain = (text: string): string => fold(text.replace(/[/\\]+/g, '/'))
