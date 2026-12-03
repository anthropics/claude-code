import CoreCall from '../../core/call'

/**
 * It becomes a hidden system reminder, unescaped: no text from data.
 *
 * @param context what the answer already tells the model, if anything
 * @param note the sentence to add
 * @returns the same, with the note last
 */
export const withChartNote = (
  context: readonly string[] | undefined,
  note: string = CoreCall.AUTO_CHART_NOTE,
): string[] => [...(context ?? []), note]
