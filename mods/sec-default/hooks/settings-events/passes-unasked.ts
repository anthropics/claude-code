import type { NextOrigin } from 'claude-code'

/**
 * Whether a settings event passes with no policy read: a read, the engine's
 * own raise, or one a person caused. No plugin's tier is asked.
 *
 * @param event the event raised (`next.event`)
 * @param origin who raised it (`next.origin`)
 * @returns true for such an event
 */
export const passesUnasked = (event: string, origin: NextOrigin): boolean =>
  event === 'settings.read' ||
  origin.tier === 'core' ||
  origin.isByPerson === true
