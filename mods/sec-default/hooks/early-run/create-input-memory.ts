import type { Args, StreamNext } from 'claude-code'

export const KEPT = 65_536
const READINGS = 4
export const ESCAPE = /[\\`^]\r?$/
const UNFINISHED =
  /([\xc2-\xf4]|[\xe0-\xf4][\x80-\xbf]|[\xf0-\xf4][\x80-\xbf]{2})$/

export const LOST_INPUT_REFUSAL =
  'what this child was sent can no longer be told; close it and open it again'

/** What a held child may have read so far, the line or character left unfinished there, and a send as it reads behind that. */
export type Seam = { before: string; begun?: string; sent: string }

/** The end of what it read, and the bytes of a character no send finished yet. */
type Reading = { text: string; part: Uint8Array }
type Held = { readings: Reading[]; sending: number; isLost: boolean }
type Outcome = Pick<StreamNext<'process.spawn'>, 'signal' | 'trace'>

/**
 * What each held child was sent: the newest 65,536 characters, a long run of
 * whitespace counted as one, from its open to its end. Never throws.
 *
 * A send that was cut short, failed or was raised beside another may or may
 * not have been written, so both readings are kept. Past four, what it read is
 * lost for good, as it is of a child whose open was not heard or has ended.
 *
 * @returns what hears each `process.spawn`
 */
export function createInputMemory() {
  const open = new Map<string, Held>()

  /** The seams to judge, and what to call once the raise is over. */
  return function heard({ child, input, base64 }: Args<'process.spawn'>): {
    seams: Seam[]
    isLost?: boolean
    ended: (outcome: Outcome) => void
  } {
    const held = open.get(child ?? '')

    if (child === undefined || (input === undefined && held)) {
      return { seams: [], ended() {} }
    }

    if (input === undefined) {
      const readings = [{ text: '', part: new Uint8Array() }]
      open.set(child, { readings, sending: 0, isLost: false })

      return { seams: [], ended: () => void open.delete(child) }
    }

    if (!held) {
      return { seams: [], isLost: true, ended() {} }
    }

    const bytes = bytesOf(input, base64)
    const { readings: before, isLost } = held
    const steps = before.map(reading => readOn(reading, bytes))
    // Ahead of the verdict, so a send raised meanwhile is judged with this one and without.
    const all = distinct(steps.flatMap(({ was, after }) => [was, after]))
    const either = all.slice(0, READINGS)
    const isAlone = held.sending === 0
    held.readings = either
    held.isLost ||= all.length > READINGS
    held.sending += 1

    return {
      seams: steps.map(({ seam }) => seam),
      isLost,
      ended({ signal, trace }) {
        const last = trace.at(-1)
        const outcome = last?.tier === 'core' ? last.outcome : undefined
        const isWritten =
          outcome === 'returned' && last?.returned?.deny === undefined
        held.sending -= 1

        if (
          (isAlone || trace.length === 0) &&
          held.readings === either &&
          (isWritten || !(signal.aborted || outcome === 'rejected'))
        ) {
          held.isLost = isLost
          held.readings = isWritten
            ? distinct(steps.map(({ after }) => after))
            : before
        }
      },
    }
  }
}

// Where `base64` is none, the child is written the text.
function bytesOf(input: string, base64?: string): Uint8Array {
  try {
    if (base64 !== undefined) {
      return Uint8Array.from(atob(base64), one => one.charCodeAt(0))
    }
  } catch {
    // Read as its text, below.
  }

  return new TextEncoder().encode(input)
}

function readOn(
  was: Reading,
  bytes: Uint8Array,
): { was: Reading; seam: Seam; after: Reading } {
  const { text, part } = was
  // One byte ahead of the rest, or the decoder takes a leading byte order mark off.
  const all = new Uint8Array(1 + part.length + bytes.length)
  all.set(part, 1)
  all.set(bytes, 1 + part.length)
  const [unfinished = ''] =
    UNFINISHED.exec(String.fromCharCode(...all.subarray(-3))) ?? []
  const whole = all.length - unfinished.length
  const sent = new TextDecoder().decode(all.subarray(0, whole)).slice(1)
  const squeezed = (text.slice(-2) + sent).replace(/\s{3,}/g, run =>
    run.includes('\n') ? '\n' : run.includes('\r') ? '\r' : ' ',
  )
  let broken = text.lastIndexOf('\n')

  // An escaped line break ends no line.
  while (
    broken > 0 &&
    ESCAPE.test(text.slice(Math.max(0, broken - 2), broken))
  ) {
    broken = text.lastIndexOf('\n', broken - 1)
  }

  const begun = text.slice(broken + 1)
  const isBegun = part.length > 0 || begun.trim() !== ''

  return {
    was,
    seam: { before: text, sent, ...(isBegun && { begun }) },
    after: {
      text: (text.slice(0, -2) + squeezed.slice(-KEPT)).slice(-KEPT),
      part: all.slice(whole),
    },
  }
}

function distinct(readings: Reading[]): Reading[] {
  return readings.filter(
    (one, nth) =>
      nth ===
      readings.findIndex(
        other =>
          one.text === other.text && one.part.join() === other.part.join(),
      ),
  )
}
