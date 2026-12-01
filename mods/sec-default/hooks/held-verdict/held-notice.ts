import type { EventResult } from 'claude-code'

import { heldKind } from './held-kind.js'

/**
 * What a person reads, once for each plugin and kind in a session, when a
 * verdict stands over the answer of a plugin they installed.
 *
 * It names the option an administrator sets to let such plugins override.
 *
 * @param plugin the plugin's name, or its batch's, as the trace names it
 * @param tool the tool the call named
 * @param held the verdict that holds, naming the rule behind it if one is
 * @returns the line
 */
export function heldNotice(
  plugin: string,
  tool: string,
  held: EventResult<'tool.check'>,
): string {
  const kind = heldKind(held)
  const standing =
    held.rule === undefined ? kind : `${kind} in your settings (${held.rule})`

  return (
    `The ${standing} stands over ${plugin}'s answer on this ${tool} call ` +
    '(allowModsToOverrideDenyRules)'
  )
}
