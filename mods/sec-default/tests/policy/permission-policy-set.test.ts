import { describe, expect, test, tier } from 'claude-code/testing'

import Policy from '../../hooks/policy'
import Fixtures from '../fixtures'

tier('prepend')

describe('permission-policy-set', () => {
  test('each key sets it by being there, whatever its value', () => {
    expect(
      [
        { permissions: { defaultMode: 'default' } },
        { permissions: { deny: [] } },
        { allowManagedPermissionRulesOnly: false },
        { autoMode: {} },
        { disableAutoMode: 'disable' },
        { isolatePeerMachines: false },
        { sandbox: {} },
        { hooks: { PermissionRequest: [] } },
        Fixtures.overridePolicyOf(false),
      ].map(Policy.permissionPolicySet),
    ).toEqual([true, true, true, true, true, true, true, true, true])
  })

  test('settings with none of them do not', () => {
    expect(
      [
        {},
        { permissions: {} },
        Fixtures.PINNING_POLICY,
        Fixtures.MANAGED_POLICY,
      ].map(Policy.permissionPolicySet),
    ).toEqual([false, false, false, false])
  })
})
