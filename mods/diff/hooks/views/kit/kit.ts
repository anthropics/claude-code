import type { PaneActions } from '../pane-actions'
import type { Ui } from './ui'

/**
 * What every part of one drawing is handed.
 *
 * The surface's elements, the controls' handlers, the body's width
 * (`props.bodyColumns`), its rows (`props.scroll.bodyRows`), whether a
 * terminal draws it, and whether the header says how to close the pane.
 */
export type Kit = {
  ui: Ui
  actions: PaneActions
  columns: number
  rows: number
  isTerminal: boolean
  hasCloseHint: boolean
}
