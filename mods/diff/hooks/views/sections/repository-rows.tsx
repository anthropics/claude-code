/* @jsxRuntime classic */
/* @jsx h */
/* @jsxFrag Fragment */
import type { RenderElement } from 'claude-code'

import PaneState from '../../pane-state'
import type { Kit } from '../kit'
import Layout from '../layout'
import { repositoryLayoutOf } from './repository-layout-of'

function reversed(text: string): string {
  return [...text].reverse().join('')
}

/**
 * A turn's edits are those of all repositories, so no tab is marked over them.
 */
export function repositoryRows(
  kit: Kit,
  model: PaneState.PaneModel,
  mostRows?: number,
): RenderElement[] {
  const { Box, Button, Select, Text } = kit.ui
  const { repositories } = model
  const isTurn = PaneState.pickedTurnOf(model) !== undefined

  const { rows, nameCells, isMenu } = repositoryLayoutOf(
    model,
    kit.columns,
    mostRows,
  )

  const names = rows.flat().map(tab => tab.name)
  const ends = names.map(name => Layout.truncateStart(name, nameCells))

  const starts = names.map(name =>
    reversed(Layout.truncateStart(reversed(name), nameCells)),
  )

  // All cut names keep one side, whichever tells more of the tabs apart.
  const fitted = new Set(ends).size > new Set(starts).size ? ends : starts

  return rows.map(tabs =>
    isMenu ? (
      <Select
        key="repository"
        label="repository"
        options={names.map((label, at) => ({ value: String(at), label }))}
        value={String(repositories.findIndex(one => one.isShown))}
        onSelect={value => kit.actions.chooseRepository(Number(value))}
      />
    ) : (
      <Box flexDirection="row" columnGap={1}>
        {tabs.map(({ name, at }) => {
          const isShown = !isTurn && repositories[at]?.isShown === true

          return (
            <Button
              key={`repository ${at}`}
              label={name}
              plain
              onPress={() => kit.actions.chooseRepository(at)}
            >
              <Text inverse={isShown} bold={isShown}>
                {` ${fitted[at]} `}
              </Text>
            </Button>
          )
        })}
      </Box>
    ),
  )
}
