import type { Settings } from 'claude-code'

import { isPersonWritable } from './is-person-writable.js'
import { ownOption } from './own-option'

/**
 * Whether the user settings file and the key bindings are held from a person's plugins: they are
 * unless a policy the person could not write sets `allowModsToWriteUserSettings` to `true`.
 *
 * @param policy the managed settings, as `$.settings.read` answers them
 * @returns false only when the organization let a person's plugins write them
 */
export const userSettingsHold = (policy: Settings) =>
  isPersonWritable(policy) ||
  ownOption(policy, 'allowModsToWriteUserSettings') !== true
