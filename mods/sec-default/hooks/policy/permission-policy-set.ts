import type { Settings } from 'claude-code'

import { ownOption } from './own-option'

const KEYS = [
  'allowManagedPermissionRulesOnly',
  'autoMode',
  'disableAutoMode',
  'isolatePeerMachines',
  'sandbox',
]

/**
 * Whether managed policy sets permission policy: any key under `permissions`,
 * one of KEYS, `hooks.PermissionRequest` or `allowModsToOverrideDenyRules`.
 * Presence is enough; no value is weighed.
 */
export const permissionPolicySet = (policy: Settings): boolean =>
  Object.keys(Object(policy.permissions)).length > 0 ||
  KEYS.some(key => Object.hasOwn(policy, key)) ||
  Object.hasOwn(Object(policy.hooks), 'PermissionRequest') ||
  ownOption(policy, 'allowModsToOverrideDenyRules') !== undefined
