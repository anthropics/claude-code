import type { EngineInterface, Settings } from 'claude-code'

import { policyView } from './policy-view.js'
import { SOURCE } from './source.js'

export function policyOf($: EngineInterface): Promise<Settings> {
  return $.settings.read(SOURCE).then(policyView)
}
