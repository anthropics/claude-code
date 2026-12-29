import Lists from '../../../lists'
import Patterns from '../../patterns'

/**
 * Counts the lines of a text that say something: no empty line and no rule.
 *
 * @param text the text, with no invisible codes
 * @returns how many there are
 */
export const contentLineCount = (text: string): number =>
  Lists.countOf(
    text.split('\n'),
    line => line !== '' && !Patterns.SEPARATOR_LINE.test(line),
  )
