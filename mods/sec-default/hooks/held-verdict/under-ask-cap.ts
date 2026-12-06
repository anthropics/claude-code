import type { EventResult, NextOrigin, Settings } from 'claude-code'

import Policy from '../policy'

type Verdict = EventResult<'tool.check'>

const REFUSAL: Verdict = Object.freeze({
  decision: 'deny',
  reason: 'your organization has a person approve this',
})

export const underAskCap =
  (origin: NextOrigin, policy: () => Promise<Settings>) =>
  async (verdict: Verdict): Promise<Verdict> =>
    verdict.decision === 'ask' &&
    verdict.setting === 'org_max_permission' &&
    origin.tier === 'user' &&
    origin.isOrganizations !== true &&
    (await Policy.decidedByPolicy(
      policy(),
      read =>
        Policy.isPersonWritable(read) ||
        (Policy.denyRulesHold(read) &&
          !Policy.isOrgPlugin(read, origin.provenance ?? '')),
    ))
      ? REFUSAL
      : verdict
