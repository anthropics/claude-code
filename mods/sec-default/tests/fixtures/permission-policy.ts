import type { Settings } from 'claude-code'

/**
 * Settings that set permission policy: bypass mode is off.
 */
export const PERMISSION_POLICY: Settings = {
  permissions: { disableBypassPermissionsMode: 'disable' },
}
