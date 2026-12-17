import { INITIAL_MODEL } from '../initial-model'
import type { PaneModel } from '../pane-model'

export const afterRepositoryPick = (
  { turns, todos, placement, isFullscreen, place }: PaneModel,
  repositories: PaneModel['repositories'],
): PaneModel => ({
  ...INITIAL_MODEL,
  repositories,
  turns,
  todos,
  placement,
  isFullscreen,
  place: { ...place, top: 0, listStart: 0 },
})
