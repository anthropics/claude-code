import type PaneState from '../../pane-state'
import Layout from '../layout'
import { repositoryNamesOf } from './repository-names-of'

/** The fewest cells of a name that still tell what it is. */
const LEAST_NAME = 6

/**
 * The fewest rows under wrapped docked tabs: a full file list and some diff.
 * It is fixed, so that tabs don't move under the pointer as the list changes.
 */
const ROWS_UNDER_DOCKED_TABS = 20

type Tab = { at: number; name: string; width: number }

function wrapped(tabs: Tab[], nameCells: number, columns: number): Tab[][] {
  const rows: Tab[][] = []

  let free = 0

  // Each tab has a cell on both sides of its name, and one between tabs.
  for (const tab of tabs) {
    const cells = Math.min(tab.width, nameCells) + 2

    if (cells > free) {
      rows.push([])
      free = columns
    }

    rows.at(-1)?.push(tab)
    free -= cells + 1
  }

  return rows
}

/**
 * The tabs take at most `mostRows` rows, or one if `mostRows` is under one,
 * once their names are cut to `nameCells`. A menu takes one row.
 */
export function repositoryLayoutOf(
  model: PaneState.PaneModel,
  columns = model.place.columns,
  mostRows = model.place.rows - ROWS_UNDER_DOCKED_TABS,
): { rows: Tab[][]; nameCells: number; isMenu: boolean } {
  const tabs = repositoryNamesOf(model.repositories.map(one => one.root))
    .map(Layout.sanitizeName)
    .map((name, at) => ({ at, name, width: Layout.chargedWidth(name) }))

  let nameCells = columns - 2

  // `mostRows` can't decide this, because it changes with a dialog's file list.
  // The engine keeps focus by position, so tabs becoming a menu would move it.
  if (wrapped(tabs, LEAST_NAME, columns).length > 1) {
    return { rows: [tabs], nameCells, isMenu: true }
  }

  while (wrapped(tabs, nameCells, columns).length > Math.max(1, mostRows)) {
    nameCells -= 1
  }

  return { rows: wrapped(tabs, nameCells, columns), nameCells, isMenu: false }
}
