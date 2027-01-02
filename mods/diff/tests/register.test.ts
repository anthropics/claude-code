import type { Args, FsEntry, On, ResultOf, SessionMessage } from 'claude-code'
import { describe, expect, mock, test, tier } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'

import Limits from '../hooks/limits'
import Names from '../hooks/names'
import OpenOutcome from '../hooks/open-outcome'
import Record from '../hooks/record'
import Fixtures from './fixtures'

tier('builtin')

type SlowReadsOptions = {
  messagesMs?: number
  beneath?: (clockOf: () => MockClock) => void
  isOpenedByDiff?: boolean
}

describe('register', () => {
  async function drawnRoundMerge($: Engine, on: On, finishedMs: number) {
    const script = { ...Fixtures.REPOSITORY, 'rev-parse --verify': 'merging' }

    let listing = Fixtures.MERGING.map(([name, kind]): FsEntry => ({
      name,
      kind,
      size: 0,
      mtimeMs: 0,
      isLink: false,
    }))

    on('fs.list', (_engine, e) => {
      const isGitDir = e.path === '/work/.git'

      return { value: isGitDir ? listing : [] }
    })

    const world = Fixtures.inRepository(on, script)

    const drawn = async () => Fixtures.textOf(await $.ui.render(Fixtures.PANE))

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(finishedMs)

    const before = await drawn()

    listing = []
    script['rev-parse --verify'] = 'merged'

    await world.clock.advance(Limits.HEAD_POLL_MS + Fixtures.SETTLE_MS)

    return { before, after: await drawn() }
  }

  test('the HEAD poll keeps a timer only while the pane is seen', async ($, on) => {
    let waits = 0
    let isUnseen = false

    on('clock.every', { ms: Limits.HEAD_POLL_MS }, (_engine, e, next) => {
      waits += 1

      return next(e)
    })
    on('command.run', { command: 'clear' }, () => ({}))

    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      isLeftUnseen: () => isUnseen,
    })

    async function waitsInTenPeriods() {
      await world.clock.settle()

      const before = waits

      await world.clock.advance(10 * Limits.HEAD_POLL_MS)

      return waits - before
    }

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)

    expect(await waitsInTenPeriods(), 'open').toBe(10)

    await $.command.run(Fixtures.CLEAR)

    expect(await waitsInTenPeriods(), 'kept open by /clear').toBe(10)

    await $.command.run(Fixtures.DIFF)

    expect(await waitsInTenPeriods(), 'closed').toBe(0)

    await $.command.run(Fixtures.DIFF)
    await $.command.run(Fixtures.DIFF)
    await $.command.run(Fixtures.DIFF)

    expect(await waitsInTenPeriods(), 'reopened, one timer').toBe(10)

    await $.command.run(Fixtures.DIFF)
    isUnseen = true
    await $.command.run(Fixtures.DIFF)

    expect(await waitsInTenPeriods(), 'open, drawn by nothing').toBe(0)

    await $.ui.render(Fixtures.PANE)

    expect(await waitsInTenPeriods(), 'drawn at last').toBe(10)
  })

  /**
   * A fake session. Each git run answers from the script as it is when the
   * run starts; once `slow.isOn`, each `diff` run takes SLOW_DIFF_MS.
   * `/clear` and `/resume` are answered, the resume restoring an edited
   * turn, and the next `refusals.count` opens are refused.
   */
  function slowGitWorld(on: On, script: Record<string, string>) {
    let transcript: readonly SessionMessage[] = []
    const opened: string[] = []
    const runs: (readonly string[])[] = []
    const slow = { isOn: false }
    const refusals = { count: 0 }
    const clock = Fixtures.startsSession(on)

    on('process.run', async ($, e) => {
      const answer = Fixtures.gitIn(e.argv, { ...script })

      runs.push(e.argv)

      if (slow.isOn && e.argv.includes('diff')) {
        await clock.sleep(Fixtures.SLOW_DIFF_MS)
      }

      return { value: answer }
    })

    on('ui.open', ($, e) => {
      if (refusals.count > 0) {
        refusals.count -= 1

        throw new Error('the host refused the pane')
      }

      opened.push(e.id)

      return Fixtures.PLACED
    })

    on('ui.close', () => ({ value: undefined }))
    on('ui.invalidate', () => ({ value: undefined }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.render', { component: 'PromptHint' }, () => Fixtures.HINT_DRAWN)
    on('session.messages', () => ({ value: [...transcript] }))
    on('settings.read', () => ({ value: {} }))
    on('tool.call', () => ({ result: 'edited' }))
    on('command.run', { command: 'clear' }, () => ({}))

    on('command.run', { command: 'resume' }, () => {
      transcript = Fixtures.EDITED_TRANSCRIPT

      return {}
    })

    mock.store(on)
    mock.env(on, {})

    return { clock, opened, runs, slow, refusals }
  }

  /**
   * Opens the pane with /diff on a changed tree, then leaves a slow read of
   * it running, as after an edit in a large repository.
   */
  async function openWithReadRunning(
    $: Engine,
    world: ReturnType<typeof slowGitWorld>,
  ) {
    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    world.slow.isOn = true

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)
  }

  const NOTICED = {
    before: expect.stringContaining('Diff unavailable'),
    after: expect.stringContaining('1 file changed'),
  }

  test("git runs at the built-in's moments and no others", async ($, on) => {
    const world = Fixtures.inRepository(on)

    let read = 0

    function spawnedSince(): string[] {
      const words = world.runs
        .slice(read)
        .map(run => Fixtures.gitWordOf(run.argv))
        .filter(word => word !== Fixtures.POLL_WORD)

      read = world.runs.length

      return words
    }

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    on('tool.call', () => ({ result: 'done' }))
    on('turn.complete', ($, e) => ({ text: e.answer }))
    on('command.run', { command: 'clear' }, () => ({}))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.hintAt(Limits.AUTO_OPEN_MIN_COLUMNS - 1))
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince(), 'the start and the footer: nothing').toEqual([])

    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      spawnedSince(),
      'an edit with no room for a pane: nothing, the width is read first',
    ).toEqual([])

    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince(), '/diff: found, then one fetch for the pane').toEqual(
      [
        'rev-parse --show-toplevel',
        'status',
        'diff --numstat',
        'ls-files',
        'diff -- app.ts',
      ],
    )

    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince(), 'an edit, the pane open: one fetch').toEqual([
      'diff --numstat',
      'ls-files',
      'diff -- app.ts',
    ])

    await $.tool.call({ tool: 'Bash', command: 'make' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince(), 'a shell command, the pane open: one fetch').toEqual(
      ['diff --numstat', 'ls-files', 'diff -- app.ts'],
    )

    await $.turn.complete({
      answer: 'done',
      durationMs: 1,
      isAborted: false,
      turnId: 't1',
      reason: 'answer',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince(), "a turn's end: nothing").toEqual([])

    await $.command.run(Fixtures.DIFF)
    await edit()
    await $.tool.call({ tool: 'Bash', command: 'make' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince(), 'the pane closed by hand: nothing').toEqual([])

    await $.command.run(Fixtures.CLEAR)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(spawnedSince()[0], '/clear forgot the repository').toBe(
      'rev-parse --show-toplevel',
    )
  })

  test('a shell command held read-only fetches nothing', async ($, on) => {
    const world = Fixtures.inRepository(on)

    const fetchesSince = (read: number) =>
      world.runs.slice(read).filter(run => run.argv.includes('--numstat'))
        .length

    on('tool.call', ($, e) => {
      const isListing = e.tool === 'Bash' && e.command === 'ls'

      return isListing ? Fixtures.READ_ONLY_ANSWER : { result: 'done' }
    })

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    const opened = world.runs.length

    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      fetchesSince(opened),
      "read-only, the pane open: nothing, as the built-in's touch is gated",
    ).toBe(0)

    const listed = world.runs.length

    await $.tool.call({ tool: 'Bash', command: 'make' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(fetchesSince(listed), 'a command that may write: one fetch').toBe(1)
  })

  /**
   * A session whose `--numstat` reads take `readMs` on the test clock and
   * return `answer` if given; `reads` records each start. Claude's first edit
   * asks to open the pane, or `/diff` opens it when `isOpenedByDiff`.
   * Transcript reads take `messagesMs`. `beneath` adds hooks that run before
   * the clock's.
   */
  async function slowReads(
    $: Engine,
    on: On,
    readMs: number,
    answer?: ResultOf['process.run'],
    { messagesMs = 0, beneath, isOpenedByDiff = false }: SlowReadsOptions = {},
  ) {
    const reads: number[] = []

    beneath?.(() => clock)

    const clock = Fixtures.startsSession(on)

    on('process.run', async ($, e) => {
      if (e.argv.includes('--numstat')) {
        reads.push(clock.now())
        await clock.sleep(readMs)

        if (answer) {
          return answer
        }
      }

      return { value: Fixtures.gitIn(e.argv) }
    })

    on('ui.open', () => Fixtures.PLACED)
    on('ui.close', () => ({ value: undefined }))
    on('ui.invalidate', () => ({ value: undefined }))
    on('ui.render', { component: 'PromptHint' }, () => Fixtures.HINT_DRAWN)
    on('session.messages', async () => {
      await clock.sleep(messagesMs)

      return { value: [] }
    })

    on('settings.read', () => ({ value: {} }))
    on('tool.call', () => ({ result: 'ran' }))
    on('command.run', { command: 'clear' }, () => ({}))
    on('ui.status', () => ({ value: undefined }))
    mock.store(on)
    mock.env(on, {})

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    if (isOpenedByDiff) {
      void $.command.run(Fixtures.DIFF)
    } else {
      await $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })
    }

    const command = () => $.tool.call({ tool: 'Bash', command: 'make' })

    return { reads, clock, command }
  }

  test('after a slow read, commands wait as long before the next', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(Fixtures.SLOW_DIFF_MS)

    expect(reads, 'the command waits as long as the read took').toEqual([0])

    await clock.advance(Fixtures.SLOW_DIFF_MS)
    await command()
    await clock.advance(Fixtures.SLOW_DIFF_MS)

    expect(
      reads,
      'a command that came during the last read also waits after it ends',
    ).toHaveLength(2)

    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads).toHaveLength(3)

    expect(reads[2]! - reads[1]!).toBeGreaterThanOrEqual(
      2 * Fixtures.SLOW_DIFF_MS,
    )
  })

  async function expectTimedOutWaits(
    $: Engine,
    on: On,
    options: SlowReadsOptions,
  ) {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Limits.GIT_TIMEOUT_MS,
      { deny: Fixtures.GIT_HUNG },
      options,
    )

    await clock.advance(Limits.GIT_TIMEOUT_MS + Fixtures.SETTLE_MS)
    await command()
    await clock.advance(Limits.TIMED_OUT_REST_MS - 2 * Fixtures.SETTLE_MS)

    expect(reads, 'held for the first wait').toHaveLength(1)

    await clock.advance(2 * Fixtures.SETTLE_MS)

    expect(reads, 'read once it ended').toHaveLength(2)

    await clock.advance(Limits.GIT_TIMEOUT_MS + Fixtures.SETTLE_MS)
    await command()

    await clock.advance(2 * Limits.TIMED_OUT_REST_MS - 3 * Fixtures.SETTLE_MS)

    expect(reads, 'a second timeout doubles the wait').toHaveLength(2)

    await clock.advance(2 * Fixtures.SETTLE_MS)

    expect(reads).toHaveLength(3)
  }

  test('after git times out, commands wait, and a second timeout doubles it', ($, on) =>
    expectTimedOutWaits($, on, { isOpenedByDiff: true }))

  test('with the pane closed, repeat asks wait out timeouts too', ($, on) =>
    expectTimedOutWaits($, on, {}))

  test('/diff reads at once, even while commands wait', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await $.command.run(Fixtures.DIFF)

    const reopening = $.command.run(Fixtures.DIFF)

    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads, 'the reopened pane read inside the wait').toHaveLength(2)

    await clock.advance(Fixtures.SLOW_DIFF_MS)

    expect(await reopening).toEqual({ text: 'Diff panel shown' })
  })

  test('an ask after one that opened nothing holds, then reads once', async ($, on) => {
    const script: Record<string, string> = {
      ...Fixtures.REPOSITORY,
      'HEAD --numstat': '',
    }

    const world = slowGitWorld(on, script)

    const listingsSince = (run: number) =>
      world.runs.slice(run).filter(argv => argv.includes('--numstat'))

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Write',
      file_path: '/tmp/notes.md',
      content: 'x',
    })

    await world.clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)

    const asked = world.runs.length

    expect(world.opened, 'a slow read that listed nothing: no pane').toEqual([])

    Object.assign(script, Fixtures.REPOSITORY)

    await edit()
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(listingsSince(asked), 'held by the wait').toHaveLength(0)

    await world.clock.advance(Fixtures.SLOW_DIFF_MS)

    expect(listingsSince(asked), 'one read once it ended').toHaveLength(1)

    await world.clock.advance(3 * Fixtures.SLOW_DIFF_MS)

    expect(world.opened, 'and the pane opens on what it lists').toEqual([
      'diff',
    ])
  })

  test('a quick read that ends a wait runs the ask it held', async ($, on) => {
    const script: Record<string, string> = {
      ...Fixtures.REPOSITORY,
      'HEAD --numstat': '',
    }

    const world = slowGitWorld(on, script)

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Write',
      file_path: '/tmp/notes.md',
      content: 'x',
    })

    await world.clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)

    Object.assign(script, Fixtures.REPOSITORY)

    await $.tool.call({ tool: 'Bash', command: 'make' })

    world.slow.isOn = false
    world.refusals.count = 1

    await $.command.run(Fixtures.DIFF).catch(() => undefined)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened,
      "/diff's read ended the wait, and the ask ran",
    ).toEqual(['diff'])
  })

  test('the first ask does not hold during a wait', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true
    world.refusals.count = 1

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    const opening = $.command.run(Fixtures.DIFF).catch(() => undefined)

    await world.clock.advance(2 * Fixtures.SLOW_DIFF_MS + 100)
    await opening

    const asked = world.runs.length

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(100)

    expect(
      world.runs.slice(asked).filter(argv => argv.includes('--numstat')),
      "read at once, inside the wait after /diff's slow read",
    ).toHaveLength(1)
  })

  test('a held ask that opens nothing reads no more', async ($, on) => {
    const world = slowGitWorld(on, {
      ...Fixtures.REPOSITORY,
      'HEAD --numstat': '',
    })

    const listings = () =>
      world.runs.filter(argv => argv.includes('--numstat')).length

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Write',
      file_path: '/tmp/notes.md',
      content: 'x',
    })

    await world.clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)
    await $.tool.call({ tool: 'Bash', command: 'make' })
    await world.clock.advance(3 * Fixtures.SLOW_DIFF_MS)

    expect(listings(), 'the first ask, then the held one').toBe(2)

    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(listings(), 'nothing landed, so nothing more').toBe(2)
  })

  test('/clear drops an open ask held during a wait', async ($, on) => {
    const world = slowGitWorld(on, {
      ...Fixtures.REPOSITORY,
      'HEAD --numstat': '',
    })

    const write = () =>
      $.tool.call({
        tool: 'Write',
        file_path: '/tmp/notes.md',
        content: 'x',
      })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await write()
    await world.clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)
    await $.tool.call({ tool: 'Bash', command: 'make' })
    await $.command.run(Fixtures.CLEAR)

    const cleared = world.runs.length

    await write()
    await world.clock.advance(4 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.runs.slice(cleared).filter(argv => argv.includes('--numstat')),
      "the new conversation's first ask, and nothing when its wait ends",
    ).toHaveLength(1)
  })

  test('a read /clear asks for covers commands kept or pending', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads, 'the command is kept for after the wait').toHaveLength(1)

    await $.command.run(Fixtures.CLEAR)
    await clock.advance(4 * Fixtures.SLOW_DIFF_MS)

    expect(reads, "/clear's read, and no second one").toHaveLength(2)

    await command()
    await $.command.run(Fixtures.CLEAR)
    await clock.advance(4 * Fixtures.SLOW_DIFF_MS)

    expect(reads, 'a command still in its debounce: covered too').toHaveLength(
      3,
    )
  })

  test('a read still running at /clear adds nothing to the next wait', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Limits.GIT_TIMEOUT_MS,
      { deny: Fixtures.GIT_HUNG },
      { isOpenedByDiff: true },
    )

    await clock.advance(
      Limits.GIT_TIMEOUT_MS + Fixtures.SETTLE_MS + Limits.TIMED_OUT_REST_MS,
    )

    await command()
    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads, 'a command read, in flight').toHaveLength(2)

    await $.command.run(Fixtures.CLEAR)
    await clock.advance(Limits.GIT_TIMEOUT_MS)

    expect(reads, "/clear's read, once that one ended").toHaveLength(3)

    await clock.advance(Limits.GIT_TIMEOUT_MS)
    await command()
    await clock.advance(Limits.TIMED_OUT_REST_MS + Fixtures.SETTLE_MS)

    expect(
      reads,
      "one timeout in the new session: 10 s, not the old session's 20 s",
    ).toHaveLength(4)
  })

  test('/clear while a read starts: never "outside a repository"', async ($, on) => {
    let isNowSlow = false
    let isUsageSlow = false

    const { clock, command } = await slowReads($, on, 100, undefined, {
      beneath: clockOf => {
        on('clock.now', {}, async ($, e, next) => {
          if (isNowSlow) {
            isNowSlow = false
            await clockOf().sleep(500)
          }

          return next(e)
        })

        on('session.usage', async ($, e, next) => {
          if (isUsageSlow) {
            await clockOf().sleep(2000)
          }

          return next(e)
        })
      },
    })

    await clock.advance(Fixtures.SETTLE_MS)
    isNowSlow = true
    await command()
    await clock.advance(Limits.REFRESH_DEBOUNCE_MS)
    isUsageSlow = true

    const clearing = $.command.run(Fixtures.CLEAR)

    await clock.advance(500)

    expect(
      Fixtures.textOf(await $.ui.render(Fixtures.PANE)),
      'a read that started before /clear read the old repository',
    ).not.toContain(Names.NOT_IN_REPOSITORY_TEXT)

    await clock.advance(2000)
    await clearing
  })

  test('a slow transcript read does not lengthen the wait', async ($, on) => {
    const { reads, clock, command } = await slowReads($, on, 0, undefined, {
      messagesMs: Fixtures.SLOW_DIFF_MS,
    })

    await clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)
    await command()
    await clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)
    await command()
    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads, 'the listing time alone sets the wait').toHaveLength(3)
  })

  test('a wait the host refused still ends once it is due', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
      undefined,
      {
        beneath: () =>
          on('clock.after', { ms: Fixtures.SLOW_DIFF_MS }, () => ({
            deny: 'timer refused',
          })),
      },
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(2 * Fixtures.SLOW_DIFF_MS + Limits.HEAD_POLL_MS)

    expect(
      reads,
      'a command kept in the wait: read once it was due',
    ).toHaveLength(2)

    await clock.advance(3 * Fixtures.SLOW_DIFF_MS)
    await command()
    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads, 'a command after the next wait was due: read').toHaveLength(3)
  })

  test('a wait whose timer was refused does not stop repeat asks', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
      { deny: Fixtures.GIT_HUNG },
      {
        beneath: () =>
          on('clock.after', { ms: Fixtures.SLOW_DIFF_MS }, () => ({
            deny: 'timer refused',
          })),
      },
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(2 * Fixtures.SLOW_DIFF_MS)

    expect(
      reads,
      'the ask kept in the wait has nothing to end it',
    ).toHaveLength(1)

    await command()
    await clock.advance(Fixtures.SETTLE_MS)

    expect(reads, 'a command after the wait was due asks again').toHaveLength(2)
  })

  test('a read kept behind a running one skips the wait if asked', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)

    expect(reads, 'a read is running').toHaveLength(2)

    await $.command.run(Fixtures.DIFF)

    const reopening = $.command.run(Fixtures.DIFF)

    await clock.advance(2100)

    expect(reads, 'started as the running read ended').toHaveLength(3)

    await clock.advance(Fixtures.SLOW_DIFF_MS)
    await reopening
  })

  test('a read kept when the pane closes is dropped', async ($, on) => {
    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(Fixtures.SETTLE_MS)
    await $.command.run(Fixtures.DIFF)
    await clock.advance(6 * Fixtures.SLOW_DIFF_MS)

    expect(reads, 'nothing read for a closed pane').toHaveLength(1)
  })

  test('a read kept past /clear never draws the pane as outside a repository', async ($, on) => {
    let isUsageSlow = false

    const { reads, clock, command } = await slowReads(
      $,
      on,
      Fixtures.SLOW_DIFF_MS,
      undefined,
      {
        beneath: clockOf => {
          on('session.usage', async ($, e, next) => {
            if (isUsageSlow) {
              await clockOf().sleep(4000)
            }

            return next(e)
          })
        },
      },
    )

    await clock.advance(Fixtures.SLOW_DIFF_MS + 100)
    await command()
    await clock.advance(Fixtures.SLOW_DIFF_MS + Fixtures.SETTLE_MS)

    expect(reads, 'a read is running').toHaveLength(2)

    await $.command.run(Fixtures.DIFF)

    const reopening = $.command.run(Fixtures.DIFF)

    await clock.advance(10)

    isUsageSlow = true

    const clearing = $.command.run(Fixtures.CLEAR)

    await clock.advance(2300)

    const drawn = Fixtures.textOf(await $.ui.render(Fixtures.PANE))

    await clock.advance(2000)
    await clearing
    await clock.advance(4 * Fixtures.SLOW_DIFF_MS)
    await reopening

    expect(drawn, 'drawn while /clear still runs').not.toContain(
      Names.NOT_IN_REPOSITORY_TEXT,
    )
  })

  test('a command in its debounce at /clear never draws the pane as outside a repository', async ($, on) => {
    let isUsageSlow = false

    const { clock, command } = await slowReads($, on, 0, undefined, {
      beneath: clockOf => {
        on('session.usage', async ($, e, next) => {
          if (isUsageSlow) {
            await clockOf().sleep(4000)
          }

          return next(e)
        })
      },
    })

    await clock.advance(Fixtures.SETTLE_MS)
    await command()
    await clock.advance(50)

    isUsageSlow = true

    const clearing = $.command.run(Fixtures.CLEAR)

    await clock.advance(300)

    const drawn = Fixtures.textOf(await $.ui.render(Fixtures.PANE))

    await clock.advance(5000)
    await clearing

    expect(drawn, 'drawn while /clear still runs').not.toContain(
      Names.NOT_IN_REPOSITORY_TEXT,
    )
  })

  test('/diff whose probe never answers probes once more', async ($, on) => {
    const probes: (readonly string[])[] = []
    const clock = Fixtures.startsSession(on)

    on('process.run', async ($, e) => {
      probes.push(e.argv)

      if (probes.length === 1) {
        await clock.sleep(Limits.GIT_TIMEOUT_MS)

        return { deny: Fixtures.GIT_HUNG }
      }

      return { value: Fixtures.NOT_A_REPOSITORY }
    })

    await $.session.start(Fixtures.SESSION)

    const ran = $.command.run(Fixtures.DIFF)

    await clock.settle()

    expect(probes, "this /diff's probe, unanswered yet").toHaveLength(1)

    await clock.advance(Limits.GIT_TIMEOUT_MS)

    expect(await ran).toEqual({
      text: expect.stringContaining("isn't in a git repository"),
    })

    expect(probes, 'then one more, which answered').toHaveLength(2)
  })

  test('two /diff typed together probe the repository once', async ($, on) => {
    const world = Fixtures.inRepository(on)

    await $.session.start(Fixtures.SESSION)

    const [first, second] = await Promise.all([
      $.command.run(Fixtures.DIFF),
      $.command.run(Fixtures.DIFF),
    ])

    const probes = world.runs.filter(run =>
      run.argv.includes('--show-toplevel'),
    )

    expect(first.text).toBe('Diff panel shown')
    expect(second.text, 'dropped while the first runs').toBeUndefined()
    expect(probes).toHaveLength(1)
  })

  test('outside a repository /diff says so, opens nothing', async ($, on) => {
    const opened: string[] = []

    Fixtures.startsSession(on)
    on('process.run', () => ({ value: Fixtures.NOT_A_REPOSITORY }))

    on('ui.open', ($, e, next) => {
      opened.push(e.id)

      return next(e)
    })

    await $.session.start(Fixtures.SESSION)

    const { text } = await $.command.run(Fixtures.DIFF)

    expect(text).toContain("isn't in a git repository")
    expect(opened).toEqual([])
  })

  test('a git that never answers is not "no repository"', async ($, on) => {
    Fixtures.startsSession(on)
    on('process.run', () => ({ deny: Fixtures.GIT_HUNG }))

    await $.session.start(Fixtures.SESSION)

    const { text } = await $.command.run(Fixtures.DIFF)

    expect(text).toContain("git didn't answer")
  })

  test('when the built-in holds /diff, the mod stands down', async ($, on) => {
    const logged: string[] = []
    const runs: Args<'process.run'>[] = []

    mock.clock(on)
    on('session.start', ($, e) => ({ cwd: e.cwd }))
    on('command.register', () => ({ deny: Fixtures.BUILTIN_HOLDS }))
    on('command.run', () => ({ text: 'the built-in /diff ran' }))
    on('tool.call', () => ({ result: 'edited' }))

    on('process.run', ($, e) => {
      runs.push(e)

      return { value: Fixtures.gitIn(e.argv) }
    })

    on('ui.log', ($, e) => {
      logged.push(e.text)

      return { value: undefined }
    })

    await $.session.start(Fixtures.SESSION)

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'the built-in /diff ran',
    })

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    expect(logged).toEqual([])
    expect(runs, 'idle: no git for /diff or the edit').toEqual([])
  })

  test('a refusal the built-in did not cause is said aloud', async ($, on) => {
    const logged: string[] = []

    mock.clock(on)
    on('session.start', ($, e) => ({ cwd: e.cwd }))

    on('command.register', () => ({
      deny: '32 commands are registered already',
    }))

    on('ui.log', ($, e) => {
      logged.push(e.text)

      return { value: undefined }
    })

    await $.session.start(Fixtures.SESSION)

    expect(logged).toEqual([
      'could not register /diff: diff: $.command.register: 32 commands are ' +
        'registered already; the diff panel is unavailable this session',
    ])
  })

  test('/diff opens the pane, unfocused, and says so', async ($, on) => {
    const world = Fixtures.inRepository(on)

    await $.session.start(Fixtures.SESSION)

    expect(world.runs, 'the start ran nothing').toEqual([])

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'Diff panel shown',
    })

    expect(world.runs[0]?.argv, '/diff found the repository first').toContain(
      '--show-toplevel',
    )

    expect(world.opened).toEqual([{ id: 'diff', title: 'Diff' }])

    await world.clock.advance(Fixtures.SETTLE_MS)

    const drawn = Fixtures.textOf(await $.ui.render(Fixtures.PANE))

    expect(drawn).toContain('1 file changed')
    expect(drawn).toContain('app.ts')
  })

  test('docked in a terminal, the pane says how to close it', async ($, on) => {
    const world = Fixtures.inRepository(on)

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    const docked = await $.ui.render(Fixtures.PANE)
    const inline = await $.ui.render(Fixtures.INLINE_PANE)
    const desktop = await $.ui.render({ ...Fixtures.PANE, surface: 'desktop' })

    const focused = await $.ui.render({
      ...Fixtures.PANE,
      props: { ...Fixtures.PANE.props, isFocused: true },
    })

    const besideDialog = await $.ui.render({
      ...Fixtures.PANE,
      props: { ...Fixtures.PANE.props, isPromptCovered: true },
    })

    expect(Fixtures.textOf(docked)).toContain('/diff to close')

    for (const drawn of [focused, besideDialog, inline, desktop]) {
      expect(Fixtures.textOf(drawn)).toContain('app.ts')
      expect(Fixtures.textOf(drawn)).not.toContain('/diff to close')
    }
  })

  test('once docked, /diff registers as immediate', async ($, on) => {
    const immediate: boolean[] = []

    on('command.register', { name: 'diff' }, ($, e, next) => {
      immediate.push(e.immediate === true)

      return next(e)
    })

    let isUnseen = false

    Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      isLeftUnseen: () => isUnseen,
    })

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIALOG_DIFF)
    await $.command.run(Fixtures.DIALOG_DIFF)

    expect(immediate, 'the dialog waits for the turn').toEqual([false])

    isUnseen = true
    await $.command.run(Fixtures.DIFF)
    await $.command.run(Fixtures.DIFF)

    expect(immediate, 'so does a pane no surface drew').toEqual([false])

    isUnseen = false
    await $.command.run(Fixtures.DIFF)

    expect(immediate).toEqual([false, true])
  })

  test('a /diff typed while one is still opening does nothing', async ($, on) => {
    const world = slowGitWorld(on, Fixtures.REPOSITORY)

    await $.session.start(Fixtures.SESSION)

    world.slow.isOn = true

    const runs = Promise.all([
      $.command.run(Fixtures.DIFF),
      $.command.run(Fixtures.DIFF),
    ])

    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    const [first, second] = await runs

    expect(first.text).toBe('Diff panel shown')
    expect(second.text).toBeUndefined()
    expect(world.opened).toHaveLength(1)

    expect((await $.command.run(Fixtures.DIFF)).text, 'the next one runs').toBe(
      'Diff panel hidden',
    )
  })

  test('an edit that lands inside a /diff close opens nothing', async ($, on) => {
    const slow = { isOn: false }

    on('store.set', { key: 'open' }, async ($, e, next) => {
      if (slow.isOn) {
        await world.clock.sleep(Fixtures.SLOW_DIFF_MS)
      }

      return next(e)
    })

    const world = Fixtures.inRepository(on)

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.command.run(Fixtures.DIFF)

    slow.isOn = true

    const closing = $.command.run(Fixtures.DIFF)

    await world.clock.advance(Fixtures.SETTLE_MS)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(2 * Fixtures.SLOW_DIFF_MS)
    await closing

    expect(world.opened).toHaveLength(1)
  })

  test('/diff closes an open pane once the repository is gone', async ($, on) => {
    const script = { ...Fixtures.REPOSITORY }
    const world = Fixtures.inRepository(on, script)

    on('command.run', { command: 'clear' }, () => ({}))

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    for (const key of Object.keys(script)) {
      Reflect.deleteProperty(script, key)
    }

    await $.command.run(Fixtures.CLEAR)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'Diff panel hidden',
    })
  })

  test('off fullscreen, /diff opens the dialog, focused', async ($, on) => {
    const world = Fixtures.inRepository(on)

    await $.session.start(Fixtures.SESSION)

    expect(await $.command.run(Fixtures.DIALOG_DIFF)).toEqual({})

    expect(world.opened[0]).toEqual({
      id: 'diff',
      title: 'Diff',
      closeOnEscape: true,
      rows: expect.any(Number),
      focus: true,
    })

    expect(await $.command.run(Fixtures.DIALOG_DIFF)).toEqual({
      text: 'Diff dialog dismissed',
    })
  })

  test('/diff again closes the pane and says so', async ($, on) => {
    const world = Fixtures.inRepository(on)

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'Diff panel hidden',
    })

    expect(world.closed.map(pane => pane.id)).toEqual(['diff'])
  })

  test('on the main screen only /diff opens, as a dialog', async ($, on) => {
    const world = Fixtures.inRepository(on)

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.MAIN_SCREEN_HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'a pane there would be an unasked dialog').toEqual([])
    expect(world.runs, 'so nothing was asked of the repository').toEqual([])

    expect(await $.command.run(Fixtures.DIALOG_DIFF)).toEqual({})

    expect(
      world.opened[0],
      "the person's /diff opens the dialog, not dismisses one",
    ).toMatchObject({ id: 'diff', focus: true })
  })

  test('a surface silent on docking opens nothing by itself', async ($, on) => {
    const world = Fixtures.inRepository(on)

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.UNSAID_HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'unknown is not a dock').toEqual([])

    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '2',
      new_string: '3',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'once a drawing says the layout docks, the next edit opens it',
    ).toEqual(['diff'])
  })

  test('an edit that failed or was refused opens nothing', async ($, on) => {
    const world = Fixtures.inRepository(on)

    const answers: ResultOf['tool.call'][] = [
      { isError: true, result: 'no such text' },
      { deny: 'not allowed' },
    ]

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    on('tool.call', () => answers.shift() ?? { result: 'edited' })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await edit()
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'neither edit landed').toEqual([])
    expect(world.runs, 'so nothing asked after the repository').toEqual([])

    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'the third did',
    ).toEqual(['diff'])
  })

  test("only the main loop's edit opens the pane", async ($, on) => {
    const world = Fixtures.inRepository(on)

    const edit = (agentId?: string) =>
      $.tool.call({
        tool: 'Write',
        file_path: '/work/app.ts',
        content: '2',
        ...(agentId !== undefined && { agentId }),
      })

    on('tool.call', () => ({ result: 'written' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await edit('a-explorer')
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'the built-in checkpoints no subagent edit').toEqual(
      [],
    )

    expect(world.runs, 'so nothing was asked of the repository').toEqual([])

    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      "the main loop's",
    ).toEqual(['diff'])
  })

  test('checkpointing off in settings: edits open nothing', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      settings: { fileCheckpointingEnabled: false },
    })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'the built-in opens on a checkpoint alone').toEqual([])

    expect(world.runs, 'so nothing was asked of the repository').toEqual([])

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'Diff panel shown',
    })
  })

  test('checkpointing off by variable: edits open nothing', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      env: { CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING: 'true' },
    })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened).toEqual([])
  })

  type ScreenChoice = {
    name: string
    settings: Record<string, unknown>
    env: Record<string, string>
    stored?: Record<string, unknown>
    opensUnasked: boolean
  }

  const BACKGROUND = { CLAUDE_CODE_SESSION_KIND: 'bg' }
  const MAIN_SCREEN = { tui: 'default' }

  const SCREEN_CHOICES: ScreenChoice[] = [
    {
      name: 'the main screen in the background',
      settings: MAIN_SCREEN,
      env: BACKGROUND,
      opensUnasked: false,
    },
    {
      name: 'the main screen in the background, the pane kept open before',
      settings: MAIN_SCREEN,
      env: BACKGROUND,
      stored: { [Names.STORE_OPEN_KEY]: true },
      opensUnasked: true,
    },
    {
      name: "no choice in the background, with another shell's variable",
      settings: {},
      env: { ...BACKGROUND, CLAUDE_CODE_NO_FLICKER: '0' },
      opensUnasked: true,
    },
    {
      name: 'fullscreen in the background',
      settings: { tui: 'fullscreen' },
      env: BACKGROUND,
      opensUnasked: true,
    },
    {
      name: 'the main screen, not in the background',
      settings: MAIN_SCREEN,
      env: {},
      opensUnasked: true,
    },
  ]

  for (const { name, opensUnasked, ...beneath } of SCREEN_CHOICES) {
    test(`${name}: an edit opens ${opensUnasked ? 'the pane' : 'nothing, /diff does'}`, async ($, on) => {
      const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, beneath)

      on('tool.call', () => ({ result: 'edited' }))

      await $.session.start(Fixtures.SESSION)
      await $.ui.render(Fixtures.HINT)

      await $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(world.opened.map(pane => pane.id)).toEqual(
        opensUnasked ? ['diff'] : [],
      )

      if (!opensUnasked) {
        expect(world.runs, 'nothing was asked of the repository').toEqual([])

        expect(await $.command.run(Fixtures.DIFF)).toEqual({
          text: 'Diff panel shown',
        })
      }
    })
  }

  test('a resumed background session with the main screen chosen opens nothing', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      settings: MAIN_SCREEN,
      env: BACKGROUND,
      messages: () => Fixtures.EDITED_TRANSCRIPT,
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened).toEqual([])
  })

  test('an open left waiting is withdrawn; /diff opens it', async ($, on) => {
    let isNarrow = true

    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      stored: { [Names.STORE_OPEN_KEY]: true },
      isLeftWaiting: () => isNarrow,
    })

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.hintAt(Limits.AUTO_OPEN_MIN_COLUMNS - 1))
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.waiting.map(pane => pane.id),
      'the edit opened',
    ).toEqual(['diff'])

    expect(
      world.closed.map(pane => pane.id),
      'and withdrew the pane the engine left waiting, so no resize seats it',
    ).toEqual(['diff'])

    expect(
      world.runs.map(run => Fixtures.gitWordOf(run.argv)).slice(0, 2),
      'the repository was found and read once before the open, as the ' +
        'built-in primes; nothing polls for a pane no one sees',
    ).toEqual(['rev-parse --show-toplevel', 'status'])

    expect(
      world.runs.map(run => Fixtures.gitWordOf(run.argv)),
      'no HEAD poll for a withdrawn pane',
    ).not.toContain(Fixtures.POLL_WORD)

    isNarrow = false

    expect(
      await $.command.run(Fixtures.diffAt(Limits.AUTO_OPEN_MIN_COLUMNS - 1)),
      '/diff opens it, where a pane believed open would have been hidden',
    ).toEqual({ text: 'Diff panel shown' })

    await $.command.run(Fixtures.diffAt(Limits.AUTO_OPEN_MIN_COLUMNS - 1))
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'closed by hand, no edit opens it again',
    ).toEqual(['diff'])
  })

  test('an unplaced open is tried again at the next edit', async ($, on) => {
    let isNarrow = true

    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      stored: { [Names.STORE_OPEN_KEY]: true },
      isLeftWaiting: () => isNarrow,
    })

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.hintAt(Limits.AUTO_OPEN_MIN_COLUMNS - 1))
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'the first try waited and was withdrawn').toEqual([])

    isNarrow = false

    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'the next edit opened it, as the built-in reads the width again then',
    ).toEqual(['diff'])
  })

  test('an edit that leaves nothing to list opens nothing', async ($, on) => {
    const script = {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
    }

    const world = Fixtures.inRepository(on, script)

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/tmp/notes.md', content: 'x' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened,
      'a write outside the repository leaves the diff empty: no pane',
    ).toEqual([])

    Object.assign(script, Fixtures.REPOSITORY)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'the next edit that changes a file opens it',
    ).toEqual(['diff'])

    expect(Fixtures.textOf(await $.ui.render(Fixtures.PANE))).toContain(
      '1 file changed',
    )
  })

  test('when git diff fails, only /diff opens the pane', async ($, on) => {
    const world = Fixtures.inRepository(on, {
      'rev-parse --path-format=absolute': '/work\n/work/.git\n/work/.git\n',
    })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'no pane that would only say it failed').toEqual([])

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'Diff panel shown',
    })

    expect(
      Fixtures.textOf(await $.ui.render(Fixtures.PANE)),
      'the person who asked still sees why it is empty',
    ).toContain('Diff unavailable')
  })

  test('a new untracked file opens the pane', async ($, on) => {
    const world = Fixtures.inRepository(on, {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
      'ls-files': 'notes.md\0',
    })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Write',
      file_path: '/work/notes.md',
      content: 'x',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened.map(pane => pane.id)).toEqual(['diff'])
  })

  test('an edit that lands during the read is not lost', async ($, on) => {
    const script = {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
    }

    const world = slowGitWorld(on, script)

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/tmp/notes.md', content: 'x' })
    await world.clock.advance(Fixtures.SLOW_DIFF_MS + 100)

    Object.assign(script, Fixtures.REPOSITORY)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      'the read begun by the write missed the edit; a read after it opens',
    ).toEqual(['diff'])
  })

  test('/clear during the read ends its retry too', async ($, on) => {
    const script = {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
    }

    const world = slowGitWorld(on, script)

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/tmp/notes.md', content: 'x' })
    await world.clock.advance(Fixtures.SLOW_DIFF_MS + 100)

    Object.assign(script, Fixtures.REPOSITORY)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(100)
    await $.command.run(Fixtures.CLEAR)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      'the edit landed before /clear, so no retry opens it afterwards',
    ).toEqual([])
  })

  test("after an empty ask, a subagent's change opens it", async ($, on) => {
    const script = {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
    }

    const world = slowGitWorld(on, script)

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/tmp/notes.md', content: 'x' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'the write left nothing to list').toEqual([])

    Object.assign(script, Fixtures.REPOSITORY)

    const subagent = { agentId: 'a-explorer' }

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
      ...subagent,
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened,
      "the main loop asked once; the subagent's change gives it something",
    ).toEqual(['diff'])
  })

  test('/clear ends a pending ask for later changes', async ($, on) => {
    const script = {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
    }

    const world = slowGitWorld(on, script)

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/tmp/notes.md', content: 'x' })
    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.command.run(Fixtures.CLEAR)

    Object.assign(script, Fixtures.REPOSITORY)

    const subagent = { agentId: 'a-explorer' }

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
      ...subagent,
    })

    await $.tool.call({ tool: 'Bash', command: 'make' })
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened,
      'the ask belonged to the conversation /clear ended; in the new one a ' +
        "subagent's edit or a command never makes the first ask",
    ).toEqual([])
  })

  test('an open the host refused is asked again', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    world.refusals.count = 1

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'the host refused the first open').toEqual([])

    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened, 'the refusal left nothing that blocks the next').toEqual(
      ['diff'],
    )
  })

  test('a pane closed during the read stays closed', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(100)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(100)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      "the person's /diff opened it and closed it while the edit read; the " +
        'edit, finding the change, still opens nothing over that close',
    ).toEqual(['diff'])
  })

  test('an open nothing draws yet is kept until drawn', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      isLeftUnseen: () => true,
    })

    const logged = Fixtures.keeping<Args<'telemetry.log'>>()

    on('telemetry.log', logged.hook)
    on('session.id', () => ({ value: 'first' }))

    await $.session.start(Fixtures.SESSION)

    expect(
      await $.command.run(Fixtures.DIALOG_DIFF),
      'said as it is, with no word of a terminal to resize',
    ).toEqual({ text: Names.AWAITS_SURFACE_TEXT })

    await world.clock.advance(Limits.HEAD_POLL_MS + Fixtures.SETTLE_MS)

    expect(
      world.unseen.map(pane => pane.id),
      '/diff opened, then fitted the rows to what it read',
    ).toEqual(['diff', 'diff'])

    expect(world.closed, 'and kept what it asked for').toEqual([])

    expect(
      world.runs
        .map(run => Fixtures.gitWordOf(run.argv))
        .filter(word => word === Fixtures.POLL_WORD),
      'HEAD was read once at the open, as ever; no poll for a pane no one sees',
    ).toEqual([Fixtures.POLL_WORD])

    expect(logged.kept, 'nor is it counted shown').toEqual([])

    const read = world.runs.length

    expect(
      Fixtures.textOf(await $.ui.render(Fixtures.INLINE_PANE)),
      'the first drawing has what the open read',
    ).toContain('app.ts')

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.runs.length,
      'and reads again, for what changed while no one saw',
    ).toBeGreaterThan(read)

    expect(
      logged.kept.map(shown =>
        shown.to === 'anthropic' ? shown.props?.trigger : undefined,
      ),
      'and counted it, as the person asked for it',
    ).toEqual([{ value: 'manual', of: [...Record.SHOWN_TRIGGERS] }])

    expect(
      await $.command.run(Fixtures.DIALOG_DIFF),
      'believed open all along, so /diff closes it',
    ).toEqual({ text: 'Diff dialog dismissed' })
  })

  test('while it waits unseen an edit reads nothing', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      stored: { [Names.STORE_OPEN_KEY]: true },
      isLeftUnseen: () => true,
    })

    const edit = () =>
      $.tool.call({
        tool: 'Edit',
        file_path: '/work/app.ts',
        old_string: '1',
        new_string: '2',
      })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await edit()
    await world.clock.advance(Fixtures.SETTLE_MS)

    const read = world.runs.length

    await edit()
    await world.clock.advance(Limits.HEAD_POLL_MS + Fixtures.SETTLE_MS)

    expect(
      world.unseen.map(pane => pane.id),
      'the first edit opened, and the second found it open',
    ).toEqual(['diff'])

    expect(world.closed, 'kept for whatever attaches').toEqual([])
    expect(world.runs.length, 'git is left alone meanwhile').toBe(read)
  })

  test('a docked pane opens once its first fetch settled', async ($, on) => {
    const opened: string[] = []
    const clock = Fixtures.startsSession(on)

    on('process.run', async ($, e) => {
      if (e.argv.includes('--numstat')) {
        await clock.sleep(Fixtures.SLOW_DIFF_MS)
      }

      return { value: Fixtures.gitIn(e.argv) }
    })

    on('ui.open', ($, e) => {
      opened.push(e.id)

      return Fixtures.PLACED
    })

    on('ui.close', () => ({ value: undefined }))
    on('ui.invalidate', () => ({ value: undefined }))
    on('ui.render', { component: 'PromptHint' }, () => Fixtures.HINT_DRAWN)
    on('session.messages', () => ({ value: [] }))
    on('settings.read', () => ({ value: {} }))
    on('tool.call', () => ({ result: 'edited' }))
    mock.store(on)
    mock.env(on, {})

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await clock.advance(Fixtures.SLOW_DIFF_MS - 1)

    expect(opened, 'git has not answered: no pane, no Loading frame').toEqual(
      [],
    )

    await clock.advance(Fixtures.SETTLE_MS)

    expect(opened, 'the fetch settled: the pane opens filled').toEqual(['diff'])

    const drawn = Fixtures.textOf(await $.ui.render(Fixtures.PANE))

    expect(drawn).toContain('1 file changed')
    expect(drawn).not.toContain('Loading diff')
  })

  test('/clear leaves an open pane up and reads afresh', async ($, on) => {
    const world = Fixtures.inRepository(on)

    on('command.run', { command: 'clear' }, () => ({}))

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    const read = world.runs.length

    await $.command.run(Fixtures.CLEAR)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.closed, 'as the built-in panel stays across /clear').toEqual(
      [],
    )

    expect(
      world.runs.slice(read).map(run => Fixtures.gitWordOf(run.argv))[0],
      'the repository found again for the conversation that starts over',
    ).toBe('rev-parse --show-toplevel')

    expect(
      Fixtures.textOf(await $.ui.render(Fixtures.PANE)),
      'drawn from the fresh read',
    ).toContain('1 file changed')
  })

  test('/clear under an open pane counts it shown again', async ($, on) => {
    const world = Fixtures.inRepository(on)
    const logged = Fixtures.keeping<Args<'telemetry.log'>>()

    let sessionId = 'first'

    on('telemetry.log', logged.hook)
    on('session.id', () => ({ value: sessionId }))
    on('tool.call', () => ({ result: 'edited' }))

    on('command.run', { command: 'clear' }, () => {
      sessionId = 'second'

      return {}
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.command.run(Fixtures.CLEAR)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.closed, 'the pane stayed up across /clear').toEqual([])

    expect(
      logged.kept.map(shown =>
        shown.to === 'anthropic' ? shown.props?.trigger : undefined,
      ),
      "once a conversation: Claude's edit opened the first, and the second, " +
        "which nobody opened, reads as the person's, as the built-in's does",
    ).toEqual([
      { value: 'auto_open', of: [...Record.SHOWN_TRIGGERS] },
      { value: 'manual', of: [...Record.SHOWN_TRIGGERS] },
    ])
  })

  test('a merge finished 3 s after the open is noticed', async ($, on) => {
    expect(
      await drawnRoundMerge($, on, 3000),
      'finished in another terminal: read with no edit or command',
    ).toEqual(NOTICED)
  })

  test('a merge finished 0.3 s after the open is noticed', async ($, on) => {
    expect(
      await drawnRoundMerge($, on, 300),
      'before the first look at HEAD on the clock: the open read it',
    ).toEqual(NOTICED)
  })

  test('a resumed session that edited opens before an edit', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      messages: () => Fixtures.EDITED_TRANSCRIPT,
    })

    await $.session.start(Fixtures.SESSION)

    expect(world.runs, 'the start itself still runs no git').toEqual([])

    await $.ui.render(Fixtures.HINT)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'open once the width is known, as the built-in opens on the restore',
    ).toEqual(['diff'])
  })

  test('a resumed session opens only where an edit would', async ($, on) => {
    const narrow = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      messages: () => Fixtures.EDITED_TRANSCRIPT,
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.hintAt(Limits.AUTO_OPEN_MIN_COLUMNS - 1))
    await narrow.clock.advance(Fixtures.SETTLE_MS)

    expect(narrow.opened, 'under the unasked floor, never kept open').toEqual(
      [],
    )

    expect(narrow.runs, 'and no git for it').toEqual([])
  })

  test('a resumed session kept open opens at the low floor', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      messages: () => Fixtures.EDITED_TRANSCRIPT,
      stored: { [Names.STORE_OPEN_KEY]: true },
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.hintAt(Limits.OPEN_MIN_COLUMNS))
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened.map(pane => pane.id)).toEqual(['diff'])
  })

  test('a clean resumed session waits for a change', async ($, on) => {
    const script = {
      ...Fixtures.REPOSITORY,
      'HEAD --shortstat': '',
      'HEAD --numstat': '',
    }

    const world = Fixtures.inRepository(on, script, {
      messages: () => Fixtures.EDITED_TRANSCRIPT,
    })

    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened,
      'its edits were committed since: the pane would say "No changes"',
    ).toEqual([])

    Object.assign(script, Fixtures.REPOSITORY)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened.map(pane => pane.id)).toEqual(['diff'])
  })

  test('a restore during a read reopens after a fresh read', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    await openWithReadRunning($, world)
    await $.command.run(Fixtures.RESUME)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      '/diff opened it; /resume, landing while a read ran, opened it again',
    ).toEqual(['diff', 'diff'])
  })

  test("a restore ignores an older read's list", async ($, on) => {
    const script = { ...Fixtures.REPOSITORY }
    const world = slowGitWorld(on, script)

    await openWithReadRunning($, world)

    Object.assign(script, { 'HEAD --shortstat': '', 'HEAD --numstat': '' })

    await $.command.run(Fixtures.RESUME)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      'the change was committed before /resume: the read begun earlier still ' +
        'listed it, the read after it lists nothing, so nothing reopens',
    ).toEqual(['diff'])
  })

  test('/clear during the read opens nothing', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.command.run(Fixtures.CLEAR)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      'what the read found belongs to the conversation /clear ended',
    ).toEqual([])
  })

  test('/diff during the read leaves one pane open', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(await $.command.run(Fixtures.DIFF)).toEqual({
      text: 'Diff panel shown',
    })

    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      'the person opened it while the edit read; the edit opens no second one',
    ).toEqual(['diff'])
  })

  test('an open that waited reads nothing over an open pane', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/work/new.ts', content: 'x' })
    await world.clock.advance(100)
    await $.command.run(Fixtures.CLEAR)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(100)
    await $.command.run(Fixtures.DIFF)

    const opened = world.runs.length

    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    const listings = world.runs
      .slice(opened)
      .filter(argv => argv.includes('--numstat'))


    expect(
      listings,
      'one read for the pane /diff opened; the waiting open, finding that ' +
        'pane, stands down without one of its own',
    ).toHaveLength(1)
  })

  test('an automatic open waits for a /diff read that starts as the running read ends', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)

    await $.tool.call({
      tool: 'Write',
      file_path: '/work/new.ts',
      content: 'x',
    })

    await world.clock.advance(100)
    await $.command.run(Fixtures.CLEAR)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(100)

    world.refusals.count = 1

    await Promise.resolve($.command.run(Fixtures.DIFF)).catch(() => undefined)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(world.opened, 'the waiting open still opened').toEqual(['diff'])
  })

  test('a pane closed while an open waited stays closed', async ($, on) => {
    const world = slowGitWorld(on, { ...Fixtures.REPOSITORY })

    world.slow.isOn = true

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.tool.call({ tool: 'Write', file_path: '/work/new.ts', content: 'x' })
    await world.clock.advance(100)
    await $.command.run(Fixtures.CLEAR)

    await $.tool.call({
      tool: 'Edit',
      file_path: '/work/app.ts',
      old_string: '1',
      new_string: '2',
    })

    await world.clock.advance(100)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(3 * Fixtures.SLOW_DIFF_MS)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(10 * Fixtures.SLOW_DIFF_MS)

    expect(
      world.opened,
      "the edit's open, waiting behind the read before /clear, found the " +
        "person's pane open and stood down, so closing it kept it closed",
    ).toEqual(['diff'])
  })

  test('a restore whose read fails opens nothing', async ($, on) => {
    const script: Record<string, string> = { ...Fixtures.REPOSITORY }
    let transcript: readonly SessionMessage[] = []

    const world = Fixtures.inRepository(on, script, {
      messages: () => transcript,
    })

    on('command.run', { command: 'resume' }, () => {
      transcript = Fixtures.EDITED_TRANSCRIPT

      return {}
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    for (const key of Object.keys(script)) {
      if (!key.startsWith('rev-parse')) {
        delete script[key]
      }
    }

    await $.command.run(Fixtures.RESUME)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.opened.map(pane => pane.id),
      'a failed read keeps the last list, which is not a reason to reopen',
    ).toEqual(['diff'])
  })

  test('a resumed session with no edits opens nothing', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      messages: () => [Fixtures.promptOf('just talk')],
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened).toEqual([])
    expect(world.runs).toEqual([])
  })

  test('a resumed session the person closed opens nothing', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      messages: () => Fixtures.EDITED_TRANSCRIPT,
      stored: { [Names.STORE_OPEN_KEY]: false },
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.opened).toEqual([])
    expect(world.runs).toEqual([])
  })

  test('/resume closes the pane, reopens it for its turns', async ($, on) => {
    let transcript: readonly SessionMessage[] = []

    const world = Fixtures.inRepository(on, Fixtures.REPOSITORY, {
      messages: () => transcript,
    })

    on('command.run', { command: 'resume' }, () => {
      transcript = Fixtures.EDITED_TRANSCRIPT

      return {}
    })

    await $.session.start(Fixtures.SESSION)
    await $.ui.render(Fixtures.HINT)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.command.run(Fixtures.RESUME)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      world.closed.map(pane => pane.id),
      'closed at /resume',
    ).toEqual(['diff'])

    expect(
      world.opened.map(pane => pane.id),
      '/diff opened it, /resume opened it again for the restored turns',
    ).toEqual(['diff', 'diff'])
  })

  test('ask attaches the hunks on screen and calls no tool', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.oneSecret())

    on('fs.list', () => ({ value: [] }))

    const called: Args<'tool.call'>[] = []

    on('tool.call', ($, e) => {
      called.push(e)

      return { result: 'called' }
    })

    on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))

    await $.session.start(Fixtures.WORKTREE_SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.ui.render(Fixtures.PANE)
    await $.ui.press({ plugin: 'diff', key: 'ask:.env' })
    await world.clock.settle()

    const armed = Fixtures.jsonOf(await $.ui.render(Fixtures.PANE))

    const notice = await $.prompt.submit({
      ...Fixtures.typedPromptOf('a task ended'),
      origin: { kind: 'task-notification' },
    })

    const submitted = await $.prompt.submit(Fixtures.typedPromptOf('why?'))

    expect(armed).toContain('asked ✓')
    expect(called).toEqual([])
    expect(notice.context ?? []).toEqual([])

    expect(world.statuses.at(-2)).toBe(
      '.env rides your next prompt (press asked ✓ to drop it)',
    )

    expect(submitted).toMatchObject({
      context: [
        'The user attached the diff of .env from the diff pane to this ' +
          'prompt:\n@@ -1 +1 @@\n-KEY=old\n+KEY=new',
      ],
    })
  })

  test('an ask with no room in the context is dropped', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.oneSecret())
    const full = 'x'.repeat(Limits.PROMPT_CONTEXT_MAX_CHARS)
    const reached: (readonly string[] | undefined)[] = []

    on('fs.list', () => ({ value: [] }))

    on('prompt.submit', ($, e) => {
      reached.push(e.context)

      return { text: e.text }
    })

    await $.session.start(Fixtures.WORKTREE_SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.ui.render(Fixtures.PANE)
    await $.ui.press({ plugin: 'diff', key: 'ask:.env' })
    await world.clock.settle()

    await $.prompt.submit(Fixtures.typedPromptOf('why?', [full]))
    await $.prompt.submit(Fixtures.typedPromptOf('and now?'))

    expect(reached).toEqual([[full], undefined])

    expect(world.statuses.at(-1)).toBe(
      ".env's diff did not fit in the prompt and was dropped",
    )
  })

  test('a worktree opens on the base it kept', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.oneSecret(), {
      stored: { 'base:/main/wt': 'uncommitted' },
    })

    await $.session.start(Fixtures.WORKTREE_SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(
      Fixtures.stringsOf(await $.ui.render(Fixtures.PANE)),
      "the built-in's base line under the header",
    ).toContain('uncommitted (vs HEAD)')
  })

  test('no repository is an answer kept until /clear', async ($, on) => {
    const { 'rev-parse --path-format=absolute': worktree = '', ...notYet } =
      Fixtures.oneSecret()

    const script = { ...notYet }
    const world = Fixtures.inRepository(on, script)

    const probesOf = () =>
      world.runs.filter(run => run.argv.includes('--show-toplevel')).length

    on('command.run', { command: 'clear' }, () => ({}))

    await $.session.start(Fixtures.WORKTREE_SESSION)

    const before = await $.command.run(Fixtures.DIFF)

    script['rev-parse --path-format=absolute'] = worktree

    const again = await $.command.run(Fixtures.DIFF)
    const probesKept = probesOf()

    await $.command.run(Fixtures.CLEAR)

    const after = await $.command.run(Fixtures.DIFF)

    await world.clock.advance(Fixtures.SETTLE_MS)
    await $.ui.render(Fixtures.PANE)

    script['rev-parse --path-format=absolute'] = Fixtures.ELSEWHERE_LINES

    const third = $.command.run(Fixtures.DIFF)

    await world.clock.advance(Fixtures.SETTLE_MS)
    await third

    expect(before.text).toContain("isn't in a git repository")

    expect(again.text, "kept, as the built-in's answer is").toContain(
      "isn't in a git repository",
    )

    expect(probesKept, 'one probe answered both').toBe(1)
    expect(after.text, '/clear forgot it').toBe('Diff panel shown')
    expect(world.opened[0]?.id).toBe('diff')
    expect(probesOf(), 'then one more, pinned from there on').toBe(2)

    expect(
      world.runs.some(run => run.argv.includes('--git-dir=/else/.git')),
    ).toBe(false)

    expect(
      world.runs
        .filter(run => run.argv.includes('--numstat'))
        .every(run => run.argv[1] === Fixtures.PINNED_LEAD[1]),
    ).toBe(true)
  })

  test('a repository that appears later waits for /diff', async ($, on) => {
    const { 'rev-parse --path-format=absolute': worktree = '', ...notYet } =
      Fixtures.oneSecret()

    const script = { ...notYet }
    const world = Fixtures.inRepository(on, script)

    on('vcs.detect', () => null)
    on('tool.call', () => ({ result: 'edited' }))

    await $.session.start(Fixtures.WORKTREE_SESSION)
    await $.ui.render(Fixtures.HINT)

    script['rev-parse --path-format=absolute'] = worktree

    await $.tool.call({
      tool: 'Edit',
      file_path: '/main/wt/.env',
      old_string: 'old',
      new_string: 'new',
    })

    await world.clock.advance(Fixtures.SETTLE_MS)

    expect(world.runs).toHaveLength(0)

    await $.command.run(Fixtures.DIFF)

    expect(world.opened.map(pane => pane.id)).toEqual(['diff'])
  })

  test('a git that cannot start is an answer, not a timeout', async ($, on) => {
    const runs: Args<'process.run'>[] = []

    Fixtures.startsSession(on)

    on('process.run', ($, e) => {
      runs.push(e)

      return e.argv.includes('--show-toplevel')
        ? { deny: Fixtures.FAILED_START }
        : { value: Fixtures.gitIn(e.argv, Fixtures.oneSecret()) }
    })

    await $.session.start(Fixtures.WORKTREE_SESSION)

    const { text } = await $.command.run(Fixtures.DIFF)
    const probes = runs.filter(run => run.argv.includes('--show-toplevel'))

    expect(text).toContain("isn't in a git repository")
    expect(probes, "this /diff's alone; no retry").toHaveLength(1)
  })

  test('/diff on a narrow terminal: the resize line', async ($, on) => {
    const world = Fixtures.inRepository(on, Fixtures.oneSecret())

    await $.session.start(Fixtures.WORKTREE_SESSION)

    const narrow = await $.command.run(
      Fixtures.diffAt(Limits.OPEN_MIN_COLUMNS - 1),
    )

    const openedNarrow = [...world.opened]

    await $.command.run(Fixtures.diffAt(Limits.OPEN_MIN_COLUMNS))

    expect(narrow.text).toContain(
      'Resize your terminal to at least 110 columns to show the diff panel',
    )

    expect(openedNarrow).toEqual([])
    expect(world.opened.map(pane => pane.id)).toEqual([Names.PANE_ID])
  })

  test('git starts at the root named at the start, after /clear too', async ($, on) => {
    const nearer = { isThere: false }

    on('vcs.detect', (_engine, e) => ({
      ...Fixtures.ACME_COPY,
      vcs: 'git',
      root: nearer.isThere ? e.path : '/work',
    }))
    on('command.run', { command: 'clear' }, () => ({}))
    on('fs.list', () => ({ value: [] }))

    const world = Fixtures.inRepository(on)

    await $.session.start({ ...Fixtures.SESSION, cwd: '/work/below' })

    const atStart = world.runs.length

    nearer.isThere = true

    await $.command.run(Fixtures.DIFF)
    await $.command.run(Fixtures.CLEAR)
    await world.clock.advance(Fixtures.SETTLE_MS)

    const probes = world.runs.filter(run => run.argv.includes('--show-toplevel'))

    expect([atStart, probes.map(run => run.init?.cwd)]).toEqual([
      0,
      ['/work', '/work'],
    ])
  })

  test("HEAD's listed time moving reads the diff again, no stat", async ($, on) => {
    const head = { mtimeMs: Fixtures.STAMP }

    on('fs.list', (_engine, e) => ({
      value:
        e.path === '/work/.git'
          ? [{ name: 'HEAD', kind: 'file', size: 2, isLink: false, ...head }]
          : [],
    }))
    on('fs.read', () => ({ value: Fixtures.HEAD_SHA }))
    on('fs.stat', () => ({ deny: 'the poll takes the listed time' }))

    const world = Fixtures.inRepository(on)
    const tickMs = Limits.HEAD_POLL_MS + Fixtures.SETTLE_MS

    await $.session.start(Fixtures.SESSION)
    await $.command.run(Fixtures.DIFF)
    await world.clock.advance(tickMs)

    const settled = world.runs.length

    await world.clock.advance(tickMs)

    const unmoved = world.runs.length

    head.mtimeMs += 1
    await world.clock.advance(tickMs)

    expect(unmoved).toBe(settled)
    expect(world.runs.length).toBeGreaterThan(unmoved)
  })

  describe('in a system a mod defines', () => {
    const TURN_END = {
      answer: 'done',
      durationMs: 1,
      isAborted: false,
      turnId: 't1',
      reason: 'answer',
    } as const

    function inAcme(
      on: On,
      beneath?: Fixtures.Beneath,
      script: Readonly<Record<string, string>> = {},
    ) {
      const acme = {
        isNamed: true,
        detects: 0,
        reads: 0,
        revision: '7',
        path: 'app.ts',
        patch: '@@ -1 +1 @@\n-was\n+is\n',
        unknown: '' as string | null,
        defaultBranch: Fixtures.ACME_COPY.defaultBranch,
      }

      on('vcs.detect', () => {
        acme.detects += 1

        const { revision, defaultBranch } = acme

        return acme.isNamed
          ? { ...Fixtures.ACME_COPY, revision, defaultBranch }
          : null
      })

      on('vcs.diff', { vcs: 'acme' }, (_engine, e) => {
        acme.reads += e.isStatOnly ? 1 : 0

        return acme.unknown === ''
          ? {
              base: `r${acme.revision}`,
              files: [Fixtures.acmeFileOf(acme.path, { patch: acme.patch })],
            }
          : { unknown: acme.unknown }
      })

      on('fs.list', () => ({ value: [] }))
      on('turn.complete', (_engine, e) => ({ text: e.answer }))

      return { acme, world: Fixtures.inRepository(on, script, beneath) }
    }

    test('its files and hunks show, and nothing spawns', async ($, on) => {
      const { world } = inAcme(on)

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Limits.HEAD_POLL_MS + Fixtures.SETTLE_MS)

      const pane = await $.ui.render(Fixtures.PANE)

      expect(Fixtures.textOf(pane)).toContain('app.ts')
      expect(Fixtures.jsonOf(pane)).toContain('was')
      expect(world.runs).toEqual([])
    })

    test('the dialog names the base it was told', async ($, on) => {
      const { world } = inAcme(on)

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIALOG_DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      const text = Fixtures.textOf(await $.ui.render(Fixtures.INLINE_PANE))

      expect(text).toContain('(vs r7)')
      expect(text).not.toContain('git')
    })

    test('unknown says why, escaped, and no older diff stays', async ($, on) => {
      const { acme, world } = inAcme(on)

      on('tool.call', () => ({ result: 'done' }))

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      acme.unknown = 'off\u001b[31mline'

      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      const texts = [
        Fixtures.textOf(await $.ui.render(Fixtures.PANE)),
        Fixtures.textOf(await $.ui.render(Fixtures.INLINE_PANE)),
      ]

      for (const text of texts) {
        expect(text).toContain('Diff unavailable')
        expect(text).toContain('[31mline)')
        expect(text).not.toContain('\u001b')
        expect(text).not.toContain('app.ts')
      }
    })

    test('ask tells a plain name, and leaves any other out', async ($, on) => {
      const { acme, world } = inAcme(on)

      on('tool.call', () => ({ result: 'done' }))
      on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))

      async function asked(key: string) {
        await world.clock.advance(Fixtures.SETTLE_MS)

        const text = Fixtures.textOf(await $.ui.render(Fixtures.PANE))

        await $.ui.press({ plugin: 'diff', key })
        await world.clock.settle()

        const sent = await $.prompt.submit(Fixtures.typedPromptOf('why?'))

        return { text, sent }
      }

      const toldAs = (name: string) => ({
        context: [
          `The user attached the diff of ${name} from the diff pane to this ` +
            'prompt:\n@@ -1 +1 @@\n-was\n+is',
        ],
      })

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)

      expect((await asked('ask:app.ts')).sent).toMatchObject(toldAs('app.ts'))

      acme.path = 'a \u{e0041}.ts'

      await $.tool.call({ tool: 'Bash', command: 'make' })

      const { text, sent } = await asked('ask:a .ts')

      expect(text).toContain('a.ts')
      expect(text).not.toContain(' ')
      expect(sent).toMatchObject(toldAs('a file'))
    })

    test("a patch is drawn and asked about as git's is", async ($, on) => {
      const lines = '-a\n+a‮ \u{e0041}\u001b[31m\t<b>\r'
      const patch = `@@ -1 +1 @@\n${lines}\n`

      const { acme, world } = inAcme(
        on,
        {},
        {
          ...Fixtures.REPOSITORY,
          'HEAD --shortstat': ' 1 file changed, 1 insertion(+), 1 deletion(-)',
          'HEAD --numstat': '1\t1\tapp.ts\0',
          '-- app.ts':
            ':100644 100644 1 2 M\0app.ts\0\0' +
            `diff --git a/app.ts b/app.ts\n${patch}`,
        },
      )

      on('command.run', { command: 'clear' }, () => ({}))
      on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))

      async function read() {
        await world.clock.advance(Fixtures.SETTLE_MS)

        const pane = Fixtures.jsonOf(await $.ui.render(Fixtures.PANE))

        await $.ui.press({ plugin: 'diff', key: 'ask:app.ts' })
        await world.clock.settle()

        const sent = await $.prompt.submit(Fixtures.typedPromptOf('why?'))

        return { pane, sent: Fixtures.jsonOf(sent), runs: world.runs.length }
      }

      acme.patch = patch

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)

      const hooked = await read()

      acme.unknown = null

      await $.command.run(Fixtures.CLEAR)

      const gits = await read()

      expect([hooked.runs, gits.runs > 0]).toEqual([0, true])
      expect(hooked.sent).toContain(JSON.stringify(lines).slice(1, -1))
      expect(hooked.sent).toBe(gits.sent)
      expect(hooked.pane).toBe(gits.pane)
    })

    test('with no hook answering, git reads as it would', async ($, on) => {
      const { acme, world } = inAcme(on, {}, Fixtures.REPOSITORY)

      acme.unknown = null

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(world.runs.map(run => Fixtures.gitWordOf(run.argv))).toEqual([
        'rev-parse --show-toplevel',
        'status',
        'diff --numstat',
        'ls-files',
        'diff -- app.ts',
        Fixtures.POLL_WORD,
      ])
    })

    test('a hook that stops answering: unavailable, then chosen anew', async ($, on) => {
      const { acme, world } = inAcme(on, {}, Fixtures.REPOSITORY)

      on('tool.call', () => ({ result: 'done' }))

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)

      acme.unknown = null

      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(Fixtures.textOf(await $.ui.render(Fixtures.PANE))).toContain(
        '(no mod answered)',
      )

      expect(world.runs, 'the open pane swaps no system').toEqual([])

      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(Fixtures.textOf(await $.ui.render(Fixtures.PANE))).not.toContain(
        'unavailable',
      )

      expect(world.runs.map(run => Fixtures.gitWordOf(run.argv))).toContain(
        'diff --numstat',
      )
    })

    test('a system named late is found by the next /diff', async ($, on) => {
      const { acme, world } = inAcme(on)

      acme.isNamed = false

      await $.session.start(Fixtures.SESSION)

      const before = await $.command.run(Fixtures.DIFF)

      acme.isNamed = true

      const after = await $.command.run(Fixtures.DIFF)

      expect(before.text).toContain("isn't in a git repository")
      expect(after.text).toBe('Diff panel shown')
      expect(world.runs, 'git was asked once').toHaveLength(1)
    })

    test('/clear leaves a base no longer offered', async ($, on) => {
      const { acme, world } = inAcme(on, { stored: { 'base:/work': 'branch' } })

      const drawn = async () => {
        await world.clock.advance(Fixtures.SETTLE_MS)

        return Fixtures.textOf(await $.ui.render(Fixtures.PANE))
      }

      on('command.run', { command: 'clear' }, () => ({}))

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIFF)

      expect(await drawn()).toContain('branch vs r7')

      acme.defaultBranch = null

      await $.command.run(Fixtures.CLEAR)

      expect(await drawn()).not.toContain('branch')
    })

    test("detect is asked again on its timer and at a turn's end", async ($, on) => {
      const { acme, world } = inAcme(on)

      const after = async (ms: number) => {
        await world.clock.advance(ms)

        return [acme.detects, acme.reads]
      }

      const tick = Limits.HEAD_POLL_MS + Fixtures.SETTLE_MS

      await $.session.start(Fixtures.SESSION)
      await $.turn.complete(TURN_END)

      const unopened = await after(Limits.REVISION_POLL_MS)

      await $.command.run(Fixtures.DIFF)

      const opened = await after(tick)

      acme.revision = '8'

      const stood = await after(tick)

      await $.turn.complete({ ...TURN_END, agentId: 'a1' })

      const afterAgent = await after(tick)

      await $.turn.complete(TURN_END)

      const afterTurn = await after(tick)
      const unmoved = await after(Limits.REVISION_POLL_MS)

      await $.command.run(Fixtures.DIFF)
      await $.turn.complete(TURN_END)

      expect([
        unopened,
        opened,
        stood,
        afterAgent,
        afterTurn,
        unmoved,
        await after(Limits.REVISION_POLL_MS * 2),
      ]).toEqual([
        [1, 0],
        [2, 3],
        [2, 3],
        [2, 3],
        [3, 4],
        [4, 4],
        [4, 4],
      ])
    })
  })

  describe('in several repositories', () => {
    const ROOTS = [
      '/work',
      '/apis/billing',
      '/apis/mail',
      '/old/mail',
      '/link',
      '/main',
      ...Array.from({ length: 40 }, (_, at) => `/many/r${at + 1}`),
    ]

    /**
     * /main is the main copy of /work.
     */
    function withAdded(
      on: On,
      added: readonly string[],
      script?: Readonly<Record<string, string>>,
      beneath?: Fixtures.Beneath,
    ) {
      const session = {
        added,
        root: '/work',
        gone: [] as string[],
        unknown: '',
        isSlow: false,
      }

      on('state.get', { plugin: 'engine', key: 'rules' }, () => ({
        value: {
          value: {
            rules: [],
            directories: session.added.map(path => ({
              path,
              source: 'session',
            })),
          },
          version: 1,
        },
      }))

      const isTop = (path: string) =>
        ROOTS.includes(path) && !session.gone.includes(path)

      on('fs.stat', async (_engine, e, next) => {
        const isMark = e.path.endsWith('/.git') && isTop(e.path.slice(0, -5))

        if (e.path === '/dead') {
          await world.clock.sleep(Limits.CHECK_TIMEOUT_MS * 9)
        }

        return e.resolve
          ? next(e)
          : isMark
            ? { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } }
            : { deny: 'ENOENT' }
      })

      on('vcs.detect', (_engine, e) =>
        isTop(e.path)
          ? {
              ...Fixtures.ACME_COPY,
              vcs: 'git',
              root: e.path,
              mainRoot: '/main',
            }
          : null,
      )

      on('vcs.diff', async () => {
        if (session.isSlow) {
          await world.clock.sleep(Fixtures.SLOW_DIFF_MS)
        }

        const patch = '@@ -1 +1 @@\n-was\n+is\n'

        return session.unknown === ''
          ? {
              base: 'HEAD',
              files: [Fixtures.acmeFileOf('other.ts', { patch })],
            }
          : { unknown: session.unknown }
      })

      on('session.root', () => ({ value: session.root }))
      on('fs.list', (_engine, e) => ({
        value: ROOTS.filter(one => one.startsWith(`${e.path}/`)).map(
          (one): FsEntry => ({
            name: one.slice(e.path.length + 1),
            kind: 'dir',
            size: 0,
            mtimeMs: 0,
            isLink: false,
          }),
        ),
      }))

      on('tool.call', () => ({ result: 'done' }))
      on('command.run', { command: ['clear', 'resume'] }, () => ({}))

      const world = Fixtures.inRepository(on, script, beneath)

      return { session, world }
    }

    async function opened(
      $: Engine,
      world: ReturnType<typeof withAdded>['world'],
    ) {
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      const ui = await $.ui.mount({
        ...Fixtures.PANE,
        plugin: 'diff',
        surface: 'terminal',
      })

      async function tabsFrom(at: number): Promise<string[]> {
        const tab = await ui.find({ key: `repository ${at}` })

        if (!tab) {
          return []
        }

        const drawn = await ui.find({ type: 'Text', text: tab.text })
        const mark = drawn?.props.inverse === true ? '*' : ''

        return [`${tab.text.trim()}${mark}`, ...(await tabsFrom(at + 1))]
      }

      async function names() {
        await ui.redraw()

        return tabsFrom(0)
      }

      return {
        drawn: async () => {
          await ui.redraw()

          return Fixtures.textOf(await ui.drawn())
        },
        names,
        pick: async (name: string) => {
          const at = (await names()).indexOf(name)

          await $.ui.press({ plugin: 'diff', key: `repository ${at}` })
          await world.clock.advance(Fixtures.SETTLE_MS)
        },
      }
    }

    test('a folder added while the pane is open is offered', async ($, on) => {
      const { session, world } = withAdded(on, [])

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      expect(await pane.names(), 'one repository, no picker').toEqual([])

      session.added = ['/work/docs', '/tmp/notes', '/apis/billing']
      await world.clock.advance(Limits.HEAD_POLL_MS)

      expect(await pane.names()).toEqual(['work*', 'billing'])

      await pane.pick('billing')

      expect(await pane.names()).toEqual(['work', 'billing*'])
      expect(await pane.drawn()).toContain('other.ts')
      expect(await pane.drawn()).not.toContain('app.ts')

      await pane.pick('work')

      expect(await pane.drawn()).toContain('app.ts')

      expect(
        world.runs.filter(run => Fixtures.jsonOf(run).includes('/apis')),
        'no git of its own runs in another repository',
      ).toEqual([])

      expect(
        world.runs.filter(run => run.argv.includes('--show-toplevel')),
        'the first is not looked for again',
      ).toHaveLength(1)
    })

    test('nothing but added folders is, and not once taken back', async ($, on) => {
      const { session, world } = withAdded(
        on,
        ['/work/docs', '/old/mail', '/link', '/main', '/apis/mail'],
        undefined,
        { landingOf: path => path.replace('/link', '/work') },
      )

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      await $.tool.call({ tool: 'Edit', file_path: '/apis/billing/tax.ts' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.names(), 'namesakes told apart').toEqual([
        'work*',
        'old/mail',
        'apis/mail',
      ])

      session.added = []
      await world.clock.advance(Limits.HEAD_POLL_MS)

      expect(await pane.names()).toEqual([])
    })

    test('the dialog grows as a narrower window wraps its tabs', async ($, on) => {
      const { world } = withAdded(on, ['/apis/mail', '/old/mail'])

      async function rowsAskedAt(bodyColumns: number) {
        const props = { ...Fixtures.INLINE_PANE.props, bodyColumns }

        await $.ui.render({ ...Fixtures.INLINE_PANE, props })
        await world.clock.settle()

        return world.opened.at(-1)?.rows
      }

      await $.session.start(Fixtures.SESSION)
      await $.command.run(Fixtures.DIALOG_DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await rowsAskedAt(80)).toBe(8)
      expect(await rowsAskedAt(26)).toBe(9)

      await $.ui.render({ ...Fixtures.PANE, surface: 'desktop' })
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(
        world.opened.at(-1)?.rows,
        "the desktop pane's width changes nothing",
      ).toBe(9)
    })

    test('one that is gone says so, and gives way once left', async ($, on) => {
      const { session, world } = withAdded(on, ['/apis/billing'])

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      session.gone = ['/apis/billing']
      await pane.pick('billing')

      expect(await pane.drawn()).toContain('(the repository is gone)')

      await pane.pick('work')

      expect(await pane.drawn()).toContain('app.ts')
      expect(await pane.names()).toEqual([])
    })

    test('a folder that does not answer holds up nothing', async ($, on) => {
      const { session, world } = withAdded(on, ['/dead'])

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      expect(await pane.drawn()).toContain('app.ts')

      session.added = ['/apis/billing']
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)
      await world.clock.advance(Limits.CHECK_TIMEOUT_MS)

      expect(await pane.names(), 'nor undoes what came after').toEqual([
        'work*',
        'billing',
      ])
    })

    test('a Read rule holds where it is, and there alone', async ($, on) => {
      const denied = { path: '/work/other.ts' }

      const { world } = withAdded(on, ['/apis/billing'], undefined, {
        readOf: path => (path === denied.path ? 'deny' : 'allow'),
      })

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      await pane.pick('billing')

      expect(await pane.drawn()).toContain('other.ts')

      denied.path = '/apis/billing/other.ts'
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.drawn()).toContain('1 read-denied')
      expect(await pane.drawn()).not.toContain('other.ts')
    })

    test('a repository that may not be read says why', async ($, on) => {
      const { session, world } = withAdded(on, ['/apis/billing'])

      session.unknown = 'its settings were refused'
      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      await pane.pick('billing')

      expect(await pane.drawn()).toContain('Diff unavailable')

      expect(await pane.drawn()).toContain(
        '(its settings were refused) — if that lasts, run claude in that',
      )

      await pane.pick('work')

      expect(await pane.drawn()).toContain('app.ts')
    })

    test('started in none, /diff shows where it is, or an added one', async ($, on) => {
      const script: Record<string, string> = {}
      const { session, world } = withAdded(on, ['/apis/billing'], script)

      session.gone = ['/work']
      await $.session.start({ ...Fixtures.SESSION, cwd: '/parked' })

      const pane = await opened($, world)

      expect(await pane.drawn()).toContain('other.ts')

      await $.ui.press({ plugin: 'diff', key: 'ask:other.ts' })
      await world.clock.settle()
      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.DIFF)

      expect(await pane.drawn(), 'closed and opened').toContain('asked ✓')

      session.root = '/apis/mail'
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.names()).toEqual(['billing*', 'mail'])

      Object.assign(script, Fixtures.REPOSITORY)
      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.drawn(), 'after a git init there').toContain('app.ts')
    })

    test('started above repositories, /diff shows those below', async ($, on) => {
      const { session, world } = withAdded(on, ['/old/mail'], {})

      // As in the Desktop app, which moves a session that it started early.
      session.root = '/apis'
      await $.session.start({ ...Fixtures.SESSION, cwd: '/parked' })

      await $.tool.call({
        tool: 'Edit',
        file_path: '/apis/mail/send/mail.ts',
        agentId: 'a-subagent',
      })

      const pane = await opened($, world)

      expect(await pane.drawn()).toContain('other.ts')

      expect(await pane.names(), 'added, edited, others').toEqual([
        'old/mail*',
        'apis/mail',
        'billing',
      ])
    })

    test('and keeps their order as Claude edits, until closed', async ($, on) => {
      const { session, world } = withAdded(on, [], {})

      session.root = '/apis'
      await $.session.start({ ...Fixtures.SESSION, cwd: '/apis' })

      const pane = await opened($, world)

      await $.tool.call({ tool: 'Edit', file_path: '/apis/mail/mail.ts' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.names()).toEqual(['billing*', 'mail'])

      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.DIFF)

      expect(await pane.names()).toEqual(['mail*', 'billing'])
    })

    test('it opens again on a picked one, until /clear', async ($, on) => {
      const { session, world } = withAdded(on, [], {})

      session.root = '/apis'
      await $.session.start({ ...Fixtures.SESSION, cwd: '/apis' })

      const pane = await opened($, world)

      await pane.pick('mail')
      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.DIFF)

      expect(await pane.names()).toEqual(['billing', 'mail*'])

      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.CLEAR)
      await $.command.run(Fixtures.DIFF)

      expect(await pane.names()).toEqual(['billing*', 'mail'])

      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.CLEAR)
      await $.tool.call({ tool: 'Edit', file_path: '/apis/mail/mail.ts' })
      await $.command.run(Fixtures.DIFF)

      expect(await pane.names()).toEqual(['mail*', 'billing'])
    })

    test('of too many, added, edited and picked ones are listed', async ($, on) => {
      const { session, world } = withAdded(on, [], {})

      session.root = '/many'
      await $.session.start({ ...Fixtures.SESSION, cwd: '/many' })
      await opened($, world)
      await $.ui.select({ plugin: 'diff', key: 'repository', value: '30' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      session.added = ['/apis/billing']
      await $.tool.call({ tool: 'Edit', file_path: '/many/r40/app.ts' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      const drawn = Fixtures.jsonOf(await $.ui.render(Fixtures.PANE))

      expect(drawn).toContain('"billing"')
      expect(drawn).toContain('"r40"')
      expect(drawn).not.toContain('"r39"')

      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.DIFF)

      expect(Fixtures.jsonOf(await $.ui.render(Fixtures.PANE))).toContain(
        '"r31"',
      )
    })

    test('in the home folder, edited ones alone', async ($, on) => {
      const { session, world } = withAdded(
        on,
        [],
        {},
        { env: { HOME: '/apis' } },
      )

      session.root = '/apis'
      await $.session.start({ ...Fixtures.SESSION, cwd: '/apis' })

      const before = await $.command.run(Fixtures.DIFF)

      await $.tool.call({
        tool: 'Edit',
        file_path: '/apis/billing/.claude/a.md',
      })

      await $.tool.call({ tool: 'Edit', file_path: '/apis/mail/mail.ts' })

      const pane = await opened($, world)

      expect(before.text).toContain("isn't in a git repository")
      expect(await pane.drawn()).toContain('other.ts')
      expect(await pane.names(), "Claude's own notes aside").toEqual([])
    })

    test('each keeps its own base, and a file asked about stays', async ($, on) => {
      const { world } = withAdded(on, ['/apis/billing'], undefined, {
        stored: { 'base:/apis/billing': 'uncommitted' },
      })

      on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))
      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)
      const before = await pane.drawn()

      await $.ui.press({ plugin: 'diff', key: 'ask:app.ts' })
      await pane.pick('billing')

      expect(await pane.drawn()).toContain('uncommitted')

      await pane.pick('work')

      expect(await pane.drawn()).toBe(before.replace('ask', 'asked ✓'))

      expect(
        Fixtures.jsonOf(await $.prompt.submit(Fixtures.typedPromptOf('why?'))),
      ).toContain('the diff of app.ts from')
    })

    test('a base read late is dropped once another is picked', async ($, on) => {
      on('store.get', { key: 'base:/apis/billing' }, async ($, e, next) => {
        await world.clock.sleep(Fixtures.SLOW_DIFF_MS)

        return next(e)
      })

      const { world } = withAdded(on, ['/apis/billing'], undefined, {
        stored: { 'base:/apis/billing': 'uncommitted' },
      })

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)
      const before = await pane.drawn()

      await pane.pick('billing')
      await pane.pick('work')
      await world.clock.advance(Fixtures.SLOW_DIFF_MS)

      expect(await pane.drawn()).toBe(before)
    })

    test('/clear under a closed pane goes back to the first', async ($, on) => {
      const { world } = withAdded(on, ['/apis/billing'])

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      await pane.pick('billing')
      await $.command.run(Fixtures.DIFF)
      await $.command.run(Fixtures.CLEAR)
      await $.command.run(Fixtures.DIFF)
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.drawn()).toContain('app.ts')
      expect(await pane.drawn()).not.toContain('other.ts')
    })

    test('of two quick picks the last one shows', async ($, on) => {
      const { session, world } = withAdded(on, ['/apis/billing'])

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      session.isSlow = true
      await pane.pick('billing')
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)

      expect(await pane.drawn()).toContain('Loading diff')

      await pane.pick('work')

      expect(await pane.drawn(), 'with no wait for the slow one').toContain(
        'app.ts',
      )

      await pane.pick('billing')
      await world.clock.advance(Fixtures.SLOW_DIFF_MS / 2)

      expect(await pane.drawn()).toContain('Loading diff')

      await world.clock.advance(Fixtures.SLOW_DIFF_MS * 4)

      expect(await pane.drawn()).toContain('other.ts')
    })

    test('a slow read is dropped once another is picked', async ($, on) => {
      const slow = { isOn: false }

      const { session, world } = withAdded(on, ['/apis/billing'], undefined, {
        messages: async () => {
          if (slow.isOn) {
            await world.clock.sleep(Fixtures.SLOW_DIFF_MS)
          }

          return []
        },
      })

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      slow.isOn = true
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)
      slow.isOn = false
      session.isSlow = true
      await pane.pick('billing')
      await world.clock.advance(Fixtures.SLOW_DIFF_MS / 2)

      expect(await pane.drawn()).not.toContain('app.ts')

      await world.clock.advance(Fixtures.SLOW_DIFF_MS * 4)

      expect(await pane.drawn()).toContain('other.ts')
    })

    test('a Read rule holds if its tab is left and picked during a read', async ($, on) => {
      const slow = { isOn: false }

      const { world } = withAdded(on, ['/apis/billing'], undefined, {
        messages: async () => {
          await (slow.isOn && world.clock.sleep(Fixtures.SLOW_DIFF_MS))

          return []
        },
        readOf: async path => {
          await (slow.isOn && world.clock.sleep(Fixtures.SETTLE_MS / 2))

          return path === '/work/app.ts' ? 'deny' : 'allow'
        },
      })

      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      slow.isOn = true
      await $.tool.call({ tool: 'Bash', command: 'make' })
      await world.clock.advance(Fixtures.SETTLE_MS)
      await pane.pick('billing')
      await world.clock.advance(Fixtures.SLOW_DIFF_MS / 2)
      await pane.pick('work')

      expect(await pane.drawn()).not.toContain('app.ts')

      await world.clock.advance(Fixtures.SLOW_DIFF_MS * 4)

      expect(await pane.drawn()).toContain('1 read-denied')
    })

    test('ask names a file of another repository whole', async ($, on) => {
      const { world } = withAdded(on, ['/apis/billing'])

      on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))
      await $.session.start(Fixtures.SESSION)

      const pane = await opened($, world)

      await pane.pick('billing')
      await pane.drawn()
      await $.ui.press({ plugin: 'diff', key: 'ask:other.ts' })
      await world.clock.settle()

      expect(
        Fixtures.jsonOf(await $.prompt.submit(Fixtures.typedPromptOf('why?'))),
      ).toContain('the diff of /apis/billing/other.ts from')
    })
  })

  describe('open-outcome-of', () => {
    test('placed: a placed pane, and an engine that resolves nothing', () => {
      expect(OpenOutcome.openOutcomeOf({ isPlaced: true })).toBe('placed')
      expect(OpenOutcome.openOutcomeOf(undefined)).toBe('placed')
    })

    test('left waiting it is withdrawn, with a reason or none', () => {
      expect(OpenOutcome.openOutcomeOf(Fixtures.LEFT_WAITING.value)).toBe(
        'withdrawn',
      )

      expect(OpenOutcome.openOutcomeOf({ isPlaced: false })).toBe('withdrawn')
    })
  })
})
