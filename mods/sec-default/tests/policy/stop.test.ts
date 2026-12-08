import { describe, expect, test, tier } from 'claude-code/testing'

import {
  hearRows,
  refusalAt,
  type Stop,
  stopText,
  toldInPlace,
  untilStopped,
} from '../../hooks/policy'

tier('prepend')

const FAILED = { name: 'guard', scope: 'managed', state: 'failed' }
const RUNNING = { name: 'audit', scope: 'managed', state: 'enabled' }

function stopOf(rows: unknown): Stop {
  const stop: Stop = { waiting: new Set() }

  hearRows(stop, rows)

  return stop
}

describe('stop', () => {
  test('a failed managed row stops, and rows without one lift', () => {
    const stop = stopOf([RUNNING, FAILED])

    expect(stop.text).toBe(stopText('guard'))

    hearRows(stop, [])

    expect(stop.text).toBeUndefined()
  })

  test('the message names the mod in plain characters, and says what to do', () => {
    expect(stopText('a"\n<b>`c')).toContain('("a b c")')
    expect(stopText('x'.repeat(200))).toContain(`("${'x'.repeat(64)}")`)
    expect(stopText('')).toContain("requires isn't running")
    expect(stopText('guard')).toContain('start a new session')
    expect(stopText('guard')).toContain('ask your admin')
  })

  test('each event is refused in its own shape', () => {
    expect(
      [
        'prompt.submit',
        'command.run',
        'session.compact',
        'session.send',
        'tool.check',
        'tool.judge',
        'vcs.status',
        'vcs.release',
        'tool.call',
        'fs.write',
      ].map(event => refusalAt(event, 'no')),
    ).toEqual([
      { drop: 'no' },
      { text: 'no' },
      { skip: 'no' },
      { isDelivered: false, reason: 'no' },
      { decision: 'deny', reason: 'no' },
      { decision: 'deny', reason: 'no' },
      { unknown: 'no' },
      { kept: 'no' },
      { deny: 'no' },
      { deny: 'no' },
    ])
  })

  test('a step is answered with the message and no tool use', async () => {
    const step = toldInPlace({ turnId: 't', index: 2 }, 'no')

    expect((await step.next()).value).toEqual({
      kind: 'text',
      index: 0,
      text: 'no',
    })
    expect((await step.next()).value).toMatchObject({
      turnId: 't',
      index: 2,
      answer: 'no',
      toolUses: [],
    })
  })

  test('a call goes on untouched until a stop, which ends one under way and starts no other', async () => {
    const stop = stopOf([])
    const refuse = (text: string) => ({ deny: text })
    const refused = { deny: stopText('guard') }
    let started = 0
    const never = () => {
      started += 1

      return new Promise<string>(() => {})
    }

    expect(await untilStopped(stop, async () => 'ran', refuse)).toBe('ran')
    expect(stop.waiting.size).toBe(0)

    const underWay = untilStopped(stop, never, refuse)

    hearRows(stop, [FAILED])

    expect(await underWay).toEqual(refused)
    expect(await untilStopped(stop, never, refuse)).toEqual(refused)
    expect(started).toBe(1)
    expect(stop.waiting.size).toBe(0)
  })
})
