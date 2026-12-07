import { describe, expect, test, tier } from 'claude-code/testing'

import Policy from '../../hooks/policy'
import Fixtures from '../fixtures'

tier('prepend')

describe('policy-view', () => {
  test('one tier is the read itself', () => {
    expect(Policy.policyView(Fixtures.MANAGED_POLICY)).toBe(
      Fixtures.MANAGED_POLICY,
    )
  })

  test('a grant needs the read and the administrators both', () => {
    const granting = Fixtures.overridePolicyOf(true)

    expect(
      [granting, {}, undefined].map(administratorPolicy =>
        Policy.denyRulesHold(
          Policy.policyView({
            ...granting,
            managedTiers: [null, 'x'],
            administratorPolicy,
          }),
        ),
      ),
    ).toEqual([false, true, true])
  })
})
