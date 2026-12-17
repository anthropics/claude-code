import type { Call } from './call.js'
import { CODE_TOOLS } from './code-tools.js'
import { KEPT, type Seam } from './create-input-memory.js'
import { isScript } from './is-script.js'
import { fold } from './placed.js'
import { stringsOf } from './strings-of.js'

/**
 * The remembered calls one of whose strings stands whole in a text that is
 * about to be run, each as the rules are asked about it.
 *
 * A command or a script counts, and a string of an `mcp__` or a registered tool, which is
 * asked about as Bash unless handed to that same tool: its single word, or a
 * script that is one bare name, only as the whole text. Of another tool's, a
 * path or a single word is no text to run. A string inside a longer word is
 * not that string, and a run of whitespace is one space. Letter case folds.
 *
 * @param remembered the calls that were not allowed
 * @param texts what a shell, an interpreter or a wrapper is handed
 * @param into the tool that is handed them, where it is one
 * @param seams where a text goes on from an earlier one: a string counts that lies across
 * @returns the calls to ask about
 */
export const handedCalls = (
  remembered: readonly Call[],
  texts: readonly string[],
  into?: string,
  seams: readonly Seam[] = [],
): Call[] => {
  const spelled = new Set(texts.map(text => text.trim()))
  const everything = linesOf([...spelled])
  const across = remembered.length > 0 ? seams.map(acrossOf) : []

  return remembered.flatMap(call => {
    const key = CODE_TOOLS.get(call.tool)
    const isMcp = call.isRegistered || call.tool.startsWith('mcp__')
    const isBare = (value: string) => isScript(call) && /^[\w.]+$/.test(value)
    const lessServed = (texts: readonly string[] = []): Lines => {
      // As they are spelled: a line break that reads as a space starts another command.
      const served = texts.map(text => text.trim())

      return served.some(text => spelled.has(text))
        ? linesOf([...spelled].filter(one => !served.includes(one)))
        : everything
    }
    const shared = lessServed(call.served)
    const held = Object.entries(call.input)
      .filter(([name]) =>
        key === undefined ? isMcp || !name.endsWith('path') : name === key,
      )
      .flatMap(([name, argument]) => {
        const { whole, all } = call.servedAt
          ? lessServed(call.servedAt.get(name))
          : shared

        return stringsOf(argument)
          .map(value => value.trim())
          .filter(value => value !== '')
          .filter(value => {
            const line = spaced(value)

            return (key === undefined ? line.includes(' ') : !isBare(value))
              ? [line, fold(line)].some(
                  one =>
                    holdsWhole(all, one) ||
                    across.some(seam => seam.holds(one)),
                )
              : (isMcp || key !== undefined) &&
                  (whole.has(fold(value)) ||
                    across.some(seam => seam.line === fold(value)))
          })
      })

    return isMcp && call.tool !== into
      ? held.map(command => ({ tool: 'Bash', input: { command } }))
      : held.slice(0, 1).map(() => call)
  })
}

const spaced = (text: string): string =>
  text.replace(/\s+/g, ' ').trim().toLowerCase()

type Lines = { whole: ReadonlySet<string>; all: string }
type Across = { line: string; holds: (value: string) => boolean }

function linesOf(texts: readonly string[]): Lines {
  // Both ways: folded alone, two words could read as one.
  const lines = texts.map(spaced).flatMap(line => [line, fold(line)])

  return { whole: new Set(lines), all: lines.join('\n') }
}

// What lies wholly before was judged as it was sent. Behind an unfinished line, no allowed call excuses a send.
function acrossOf({ before, begun, sent }: Seam): Across {
  const head = before.replace(/\s+/g, ' ').toLowerCase()
  const rest = headOf(sent).toLowerCase()
  const tail = head.endsWith(' ') ? rest.trimStart() : rest
  const word = begun?.split(/[\n\r]/).at(-1)
  const forms = [
    { ahead: head, behind: tail },
    { ahead: fold(head), behind: fold(tail) },
  ]

  return {
    line: word === undefined ? '' : rest.trim() && fold(spaced(word + rest)),
    holds: value =>
      forms.some(({ ahead, behind }) => {
        const near = ahead.slice(-value.length)
        const from = near.length - value.length + 1
        const across = near + behind.slice(0, value.length)

        return (
          holdsWhole(across, value, from, near.length) ||
          (begun !== undefined && holdsWhole(behind, value))
        )
      }),
  }
}

// The first KEPT characters of a text with each run of whitespace one space. Only as much is read as gives them.
function headOf(text: string): string {
  let taken = KEPT
  let head = text.slice(0, taken).replace(/\s+/g, ' ')

  while (head.length < KEPT && taken < text.length) {
    taken *= 2
    head = text.slice(0, taken).replace(/\s+/g, ' ')
  }

  return head.slice(0, KEPT)
}

const SHORT_OVERLAP = 32

function holdsWhole(
  text: string,
  value: string,
  from = 0,
  to = Infinity,
): boolean {
  const isJoined = (before = '', after = '') => /^\w\w$/.test(before + after)
  let at = text.indexOf(value, from)
  let step = ''

  while (at !== -1 && at < to) {
    const end = at + value.length
    const isWhole =
      !isJoined(text[at - 1], value[0]) && !isJoined(value.at(-1), text[end])

    if (isWhole) {
      return true
    }

    // What led from one match to the next does so again, so a long overlap is not read twice.
    if (step !== '' && text.startsWith(step, end)) {
      at += step.length
    } else {
      at = text.indexOf(value, at + 1)
      step = end - at > SHORT_OVERLAP ? text.slice(end, at + value.length) : ''
    }
  }

  return false
}
