/* @jsxRuntime classic */
/* @jsx h */
/* @jsxFrag Fragment */
import type { RenderElement } from 'claude-code'

import PaneState from '../../pane-state'
import type { Kit } from '../kit'
import Layout from '../layout'
import { repositoryNamesOf } from './repository-names-of'

/** The fewest cells of a name that still tell what it is. */
const LEAST_NAME = 6

/**
 * A turn's edits are those of all repositories, so no tab is marked over them.
 */
export function repositoryRow(
  kit: Kit,
  model: PaneState.PaneModel,
): RenderElement | null {
  const { Box, Button, Select, Text } = kit.ui
  const { repositories } = model

  if (repositories.length === 0) {
    return null
  }

  const isTurn = PaneState.pickedTurnOf(model) !== undefined

  const names = repositoryNamesOf(repositories.map(one => one.root)).map(
    Layout.sanitizeName,
  )

  // Each tab has a cell on both sides of its name, and one between tabs.
  const widths = names.map(Layout.chargedWidth)
  const isFitting = (most: number) =>
    widths.reduce((sum, width) => sum + Math.min(width, most) + 3, -1) <=
    kit.columns

  let room = Math.max(...widths)

  while (room > LEAST_NAME && !isFitting(room)) {
    room -= 1
  }

  return !isFitting(room) ? (
    <Select
      key="repository"
      label="repository"
      options={names.map((label, at) => ({ value: String(at), label }))}
      value={String(repositories.findIndex(one => one.isShown))}
      onSelect={value => kit.actions.chooseRepository(Number(value))}
    />
  ) : (
    <Box flexDirection="row" columnGap={1}>
      {names.map((name, at) => {
        const isShown = !isTurn && repositories[at]?.isShown === true

        return (
          <Button
            key={`repository ${at}`}
            plain
            onPress={() => kit.actions.chooseRepository(at)}
          >
            <Text inverse={isShown} bold={isShown}>
              {` ${Layout.truncateStart(name, room)} `}
            </Text>
          </Button>
        )
      })}
    </Box>
  )
}
