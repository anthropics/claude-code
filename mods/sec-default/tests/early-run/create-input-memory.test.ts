import { describe, expect, test, tier } from 'claude-code/testing'

import EarlyRun from '../../hooks/early-run'

tier('prepend')

describe('create-input-memory', () => {
  const argv = ['helper']
  const { signal } = new AbortController()
  const refused = { signal, trace: [] }
  const written = {
    signal,
    trace: [Object({ tier: 'core', outcome: 'returned', returned: {} })],
  }

  test("a child's sends read as one input, from its open to its end", () => {
    const heard = EarlyRun.createInputMemory()
    const child = 'one'
    const opened = heard({ argv, child })

    heard({ argv, child, input: 'a' }).ended(written)
    heard({ argv, child, input: 'b' }).ended(refused)
    heard({ argv, child, input: '\ufffd', base64: 'ww==' }).ended(written)
    heard({ argv, child: 'other', input: 'c' }).ended(written)

    const last = heard({ argv, child, input: '\ufffd', base64: 'qQ==' })

    expect(last.seams).toEqual([{ before: 'a', begun: 'a', sent: 'é' }])

    last.ended(written)
    opened.ended(written)

    expect(heard({ argv, child, input: 'd' }).isLost).toBe(true)
  })
})
