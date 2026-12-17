/* @jsxRuntime classic */
/* @jsx h */
/* @jsxFrag Fragment */
import type { RenderElement } from 'claude-code'

import Limits from '../../limits'
import Names from '../../names'
import PaneState from '../../pane-state'
import Detail from '../detail'
import Entries from '../entries'
import type { Kit } from '../kit'
import Layout from '../layout'
import { preludeOf } from '../prelude-of'
import Sections from '../sections'
import { dialogEntriesOf } from './dialog-entries-of'
import { dialogRowsOf } from './dialog-rows-of'
import { dialogWindowOf } from './dialog-window-of'

/**
 * The inline pane (DiffDialog): its title, the dim count, then the file
 * list's window, or the picked file's detail alone, and the key hints.
 *
 * Every file lists in the built-in's order, five at a time round the
 * selected row (`❯ `, where the focus ring starts and what its walk moves,
 * ui.focus); Enter views that file, Escape backs out or closes. A list short
 * of rows drops its blank ones: overflowing, its arrows would only scroll.
 *
 * @param kit the elements, the handlers, the width
 * @param model the pane's state
 * @returns the pane's tree
 */
export function dialogPane(
  kit: Kit,
  model: PaneState.PaneModel,
): RenderElement {
  const { Box, Text } = kit.ui
  const prelude = preludeOf(kit, model)

  if (prelude) {
    return prelude
  }

  const turn = PaneState.pickedTurnOf(model)
  const { data } = model
  const entries = dialogEntriesOf(model)
  const totals = turn ? PaneState.turnTotalsOf(turn) : (data?.stats ?? null)
  const isTurn = model.source.kind === 'turn'
  const isPaged = entries.length > Limits.MAX_VISIBLE_FILES
  const picked = entries.find(entry => entry.path === model.selectedPath)
  const selected = picked ?? entries[0]
  const isDetail = model.dialogView === 'detail' && picked !== undefined
  const gap = isDetail || kit.rows >= dialogRowsOf(model) ? 1 : 0

  const start = dialogWindowOf(
    model,
    entries.map(entry => entry.path),
  )

  const shown = entries.slice(start, start + Limits.MAX_VISIBLE_FILES)
  const blankEdge = Sections.dimNote(kit, ' ')
  const below = entries.length - start - shown.length

  const isTooMany =
    !isTurn &&
    data !== null &&
    data.stats.filesCount > 0 &&
    entries.length === 0

  const emptyWords = isTurn
    ? 'No file changes in this turn'
    : isTooMany
      ? 'Too many files to display details'
      : model.unknownReason !== null
        ? `Diff unavailable (${Layout.sanitizeName(model.unknownReason)})`
        : 'No changes yet'

  const deniedCount = PaneState.deniedCountOf(model)
  const denied = deniedCount > 0 ? ` \u00b7 ${deniedCount} read-denied` : ''
  const waiting = turn ? (turn.uncheckedCount ?? 0) : model.unchecked.length
  const uncounted = turn ? [] : model.unchecked
  const notShown = waiting > 0 ? ` \u00b7 ${waiting} not shown` : ''

  const message =
    entries.length > 0
      ? null
      : waiting > 0
        ? Names.uncheckedTextOf(model.isLoading)
        : deniedCount > 0
          ? 'Only read-denied files changed'
          : emptyWords

  const subtitle = totals && (
    <Text dimColor wrap="truncate-end">
      {`${Layout.plural(totals.filesCount, 'file')} changed `}
      {Sections.diffStat(
        kit,
        uncounted.reduce((sum, one) => sum - one.added, totals.linesAdded),
        uncounted.reduce((sum, one) => sum - one.removed, totals.linesRemoved),
      )}
      {denied + notShown}
    </Text>
  )

  const noteOf = (entry: Entries.BodyEntry) =>
    entry.isUntracked ? 'untracked' : entry.isBinary ? 'Binary file' : null

  const rowOf = (entry: Entries.BodyEntry) =>
    Sections.dialogFileRow(
      kit,
      {
        key: Sections.fileKeyOf(entry),
        path: entry.path,
        displayPath: entry.displayPath,
        added: entry.added,
        removed: entry.removed,
        note: noteOf(entry),
        isSelected: entry === selected,
      },
      () => kit.actions.selectFile(entry.path),
    )

  function moreOf(way: 'up' | 'down', count: number): RenderElement {
    const arrow = way === 'up' ? '\u2191' : '\u2193'
    const words = Layout.plural(count, 'file').replace(' ', ' more ')

    return Sections.dimNote(kit, ` ${arrow} ${words}`)
  }

  const pagedEdgeOf = (way: 'up' | 'down', count: number) =>
    count > 0 ? moreOf(way, count) : blankEdge

  const edgeOf = (way: 'up' | 'down', count: number) =>
    isPaged ? pagedEdgeOf(way, count) : null

  const detailOf = (entry: Entries.BodyEntry): RenderElement[] => [
    Detail.detailView(
      kit,
      Entries.detailModelOf(entry, model),
      Detail.BODY_BUDGET,
    ).element,
  ]

  const rows = Sections.present([
    edgeOf('up', start),
    ...shown.map(rowOf),
    edgeOf('down', below),
  ])

  const listing = isDetail && picked ? detailOf(picked) : rows
  const body = message === null ? listing : [Sections.dimNote(kit, message)]

  const hint = isDetail
    ? '\u2191/\u2193 to scroll \u00b7 esc to go back'
    : '\u2191/\u2193 to select \u00b7 enter to view \u00b7 esc to close'

  return (
    <Box flexDirection="column">
      {Sections.present([
        Sections.titleRow(kit, PaneState.dialogTitleOf(model)),
        <Box height={gap} />,
        subtitle,
        Sections.repositoryRow(kit, model),
        Sections.sourcePicker(kit, model),
        <Box flexDirection="column" marginTop={gap} marginBottom={gap}>
          {body}
        </Box>,
        Sections.dimNote(kit, hint),
      ])}
    </Box>
  )
}
