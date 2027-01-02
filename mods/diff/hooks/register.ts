import type {
  Args,
  On,
  PaneOpenArgs,
  ResultOf,
  SessionMessage,
  Timer,
} from 'claude-code'

import Access from './access'
import Ask from './ask'
import Backend from './backend'
import { COMMAND_SPEC, DOCKED_COMMAND_SPEC } from './command-spec'
import { drawnFilesOf } from './drawn-files-of'
import { entriesOf } from './entries-of'
import type Git from './git'
import type { Host } from './host'
import { isCheckpointing } from './is-checkpointing'
import { isOnPaneSurface } from './is-on-pane-surface'
import { isRecord } from './is-record'
import Limits from './limits'
import { messageOf } from './message-of'
import { mtimeOf } from './mtime-of'
import Names from './names'
import OpenOutcome from './open-outcome'
import PaneState from './pane-state'
import PaneToggle from './pane-toggle'
import Record from './record'
import { refreshRestOf } from './refresh-rest-of'
import { rootsBelowOf } from './roots-below-of'
import Tools from './tools'
import Turns from './turns'
import Views from './views'

/**
 * Registers the diff pane: `/diff` once the built-in stands down, the
 * pane's drawing and refresh, its opening on Claude's first edit, the ask.
 *
 * Git runs when the built-in's would: none at the start; `/diff` or the main
 * loop's first edit that may open the pane pins the backend, until `/clear`,
 * which reads afresh under a pane it leaves open. Reads an edit or command
 * causes then wait after a slow one (refreshRestOf).
 *
 * @param on the engine's registrar
 */
export function register(on: On) {
  let host: Host | null = null
  let backend: Backend.Backend | null = null
  let ownBackend: Backend.Backend | null = null
  let homeRoot: string | null = null
  let elsewhere: string | null = null
  let chosenRoot: string | null = null
  let others: readonly string[] = []
  let searched: string | null = null
  let probing: Promise<boolean> | null = null
  let sessionStartMs = 0
  let isPaneOpen = false
  let awaited: (typeof Record.SHOWN_TRIGGERS)[number] | null = null
  let dialogRows: number | null = null
  let dialogColumns = 0
  let hasAutoOpened = false
  let hasStartedOutsideRepository = false
  let isAutoOpenPending = false
  let isOpenAskKept = false
  let personCloses = 0
  let heldKey: string | undefined
  let isToggling = false
  let hasRestoredEdits = false
  let columns: number | null = null
  let shownSessionId: string | null = null
  let armed: (Ask.ArmedAsk & Access.NamedFile) | null = null
  let arming: Promise<void> | null = null
  let carrying: Ask.ArmedAsk | null = null
  let turns: readonly Turns.TurnDiff[] = []
  let picks = 0
  let wanted: PaneState.Source | null = null
  let pressed: { path: string } | null = null
  let rulesKey: string | null = null
  let rechecksDue = 0
  let isRetryDue = false
  let hasUntold = false
  let isRefreshing = false
  let isRefreshQueued = false
  let isQueuedAsked = false
  let timedOutRefreshes = 0
  let restDueMs: number | null = null
  let reading: Promise<void> = Promise.resolve()
  let generation = 0
  let landed = 0
  let bodyStamp: string | null = null
  let bodyBase: string | null = null

  const bodyLoads = new Set<string>()

  const polled = { toplevel: '', headKey: '' }
  const pin = { cwd: '', mainRoot: '', isEmpty: false, epoch: 0 }
  const detectedRoots = new Map<string, string | null>()
  const editedFolders = new Set<string>()

  let model: PaneState.PaneModel = PaneState.INITIAL_MODEL

  const timers = new Map<'refresh' | 'redraw' | 'poll' | 'rest', Timer>()
  const loggedBaseKinds = new Set<'ok' | 'sad'>()

  const currentOf = (engine: Host): Host => host ?? engine

  const copyAt = (engine: Host, path: string) =>
    currentOf(engine)
      .detect({ path })
      .catch(() => null)

  const isPaneSeen = (): boolean => isPaneOpen && awaited === null

  const backendHostOf = (engine: Host): Backend.BackendHost => ({
    run: (argv, init) =>
      currentOf(engine).run(
        argv,
        pin.cwd === '' ? init : { cwd: pin.cwd, ...init },
      ),
    readFile: path => currentOf(engine).readFile(path),
    detect: () => copyAt(engine, pin.cwd || '.'),
    diff: input => currentOf(engine).diff(input),
    mtimeOf: path => mtimeOf(currentOf(engine))(path),
    entriesOf: dir => entriesOf(currentOf(engine))(dir),
    nowMs: () => currentOf(engine).now(),
    sessionStartMsOf: () => sessionStartMs,
    onBranchBase: base => {
      const isError = base.kind === 'error'

      const outcome: Record.MarkOutcome = isError
        ? { kind: 'sad', reason: base.reason }
        : {
            kind: 'ok',
            props: {
              outcome: { value: base.kind, of: Record.BASE_OUTCOMES },
            },
          }

      if (!loggedBaseKinds.has(outcome.kind)) {
        loggedBaseKinds.add(outcome.kind)

        Record.recorderOf(currentOf(engine)).mark(
          Record.FEATURES.baseResolve,
          outcome,
        )
      }
    },
  })

  function pinBackend(engine: Host, isAsked = false): Promise<boolean> {
    if (backend || (pin.isEmpty && !isAsked)) {
      return Promise.resolve(true)
    }

    if (!probing) {
      const probe = probeBackend(engine).finally(() => {
        probing = probing === probe ? null : probing
      })

      probing = probe
    }

    return probing
  }

  async function probeBackend(engine: Host): Promise<boolean> {
    const asked = { isAnswered: true }
    const { run, ...probeHost } = backendHostOf(engine)
    const picked = elsewhere
    const { epoch } = pin

    const other =
      picked === null
        ? null
        : await Backend.otherBackendOf(
            { ...probeHost, detect: () => copyAt(engine, picked) },
            picked,
          )

    const probed =
      other ??
      ownBackend ??
      (await Backend.backendOf(
        {
          ...probeHost,
          run: (argv, init) =>
            run(argv, init).catch((error: unknown) => {
              asked.isAnswered &&=
                argv[0] !== 'git' || !/\baborted\b/.test(messageOf(error))

              throw error
            }),
        },
        Backend.INSTALLED_BACKEND_PROBES,
        pin.isEmpty,
      ))

    if (epoch !== pin.epoch) {
      return false
    }

    if (!other) {
      elsewhere = null
      ownBackend = probed
      homeRoot = probed?.repository.toplevel ?? null
    }

    backend ??= probed
    pin.isEmpty = backend === null && asked.isAnswered

    if (!probed || backend !== probed) {
      return asked.isAnswered || backend !== null
    }

    startPoll(engine, probed)

    const stored = PaneState.baseModeOf(
      await engine
        .storeGet(Names.baseStoreKeyOf(probed.repository.toplevel))
        .catch(() => undefined),
    )

    if (epoch !== pin.epoch) {
      return false
    }

    const mode = [stored, model.requestedMode, ...probed.baseModes].find(
      one => one && probed.baseModes.includes(one),
    )

    model = {
      ...model,
      words: probed.words,
      baseModes: probed.baseModes,
      repositories: repositoriesOf(),
      ...(mode && { requestedMode: mode }),
    }

    return true
  }

  function repositoriesOf(): PaneState.PaneModel['repositories'] {
    const roots = [...(homeRoot === null ? [] : [homeRoot]), ...others]
    const shown = elsewhere ?? homeRoot

    return roots.length < 2
      ? []
      : roots.map(root => ({ root, isShown: root === shown }))
  }

  const filesIn = (all: readonly Turns.TurnDiff[]) =>
    all.flatMap(turn => turn.files.map(file => file.path))

  /**
   * Keeps the folders that Claude edited in, but for its own notes' and
   * settings'.
   *
   * @param files the edited files
   */
  function noteEdits(files: readonly string[]) {
    for (const file of files) {
      if (!/[\\/]\.claude[\\/]/.test(file)) {
        editedFolders.add(file.replace(/[\\/][^\\/]*$/, ''))
      }
    }
  }

  async function findRepositories(engine: Host): Promise<void> {
    const root = await engine.root().catch(() => pin.cwd)
    const added = await engine.addedFolders().catch((): string[] => [])
    const isHomeless = homeRoot === null
    const folders = isHomeless ? [root, ...added] : added
    const edited = isHomeless ? [...editedFolders] : []
    const named = [...folders, ...edited].join('\n')

    if (named === searched) {
      return
    }

    searched = named

    const realOf = (path: string) =>
      engine.resolve(path).then(({ realPath = path }) => realPath)

    const copies = await Promise.all(
      folders.map(folder =>
        Access.withinTime(
          engine,
          realOf(folder).then(real => copyAt(engine, real)),
          undefined,
        ),
      ),
    )

    const roots = copies.flatMap(copy => (copy?.vcs === 'git' ? copy.root : []))

    const below =
      isHomeless && !copies[0]
        ? await rootsBelowOf(engine, root.replace(/[\\/]$/, ''), edited)
        : []

    // The Desktop app adds the main copy of a session in a worktree by itself.
    const own = [await realOf(pin.cwd).catch(() => pin.cwd), pin.mainRoot]

    const found = [...new Set([...roots, ...below])]
      .filter(one => !own.includes(one))
      .filter(
        (one, at) => at < Limits.MAX_OTHER_REPOSITORIES || one === chosenRoot,
      )
      .concat(elsewhere ?? [])

    if (searched !== named) {
      return
    }

    // An open pane keeps its order: an open menu holds its highlight by row.
    const kept = isPaneOpen ? others.filter(one => found.includes(one)) : []

    others = [...new Set([...kept, ...found])]

    model = { ...model, repositories: repositoriesOf() }
    redraw(engine)
  }

  function unpin() {
    backend = null
    probing = null
    pin.isEmpty = false
    pin.epoch += 1
    detectedRoots.clear()
    polled.toplevel = ''
    polled.headKey = ''
    stopPoll()
    timers.get('rest')?.cancel()
    timers.delete('rest')
    timedOutRefreshes = 0
    isRefreshQueued = false
    isQueuedAsked = false
    timers.get('refresh')?.cancel()
    timers.delete('refresh')
  }

  function leaveRepository() {
    unpin()
    bodyStamp = null
    bodyBase = null
    bodyLoads.clear()
    pressed = null
    picks += 1
    wanted = null
    searched = null
  }

  function dialogPane(): PaneOpenArgs {
    return {
      id: Names.PANE_ID,
      title: Names.PANE_TITLE,
      closeOnEscape: true,
      rows: Views.dialogRowsOf(model, dialogColumns),
    }
  }

  function fitDialog(engine: Host) {
    const rows = Views.dialogRowsOf(model, dialogColumns)

    const isStale =
      isPaneOpen && model.isFullscreen === false && rows !== dialogRows

    if (isStale) {
      dialogRows = rows
      void engine.openPane(dialogPane()).catch(() => undefined)
    }
  }

  function redraw(engine: Host) {
    fitDialog(engine)

    if (timers.has('redraw')) {
      return
    }

    timers.set(
      'redraw',
      engine.after(Limits.REDRAW_COALESCE_MS, () => {
        timers.delete('redraw')
        engine.invalidate()
      }),
    )
  }

  async function rootsOf(engine: Host): Promise<readonly string[] | null> {
    const cwd = await Access.withinTime(engine, engine.cwd(), null)

    if (cwd === null) {
      return null
    }

    const toplevel = homeRoot ?? cwd

    if (cwd !== toplevel && !detectedRoots.has(cwd)) {
      const copy = await Access.withinTime(
        engine,
        engine.detect({ path: cwd }).catch(() => 'refused' as const),
        undefined,
      )

      if (copy === undefined) {
        return null
      }

      if (copy === 'refused') {
        return Access.possibleRootsOf(cwd, toplevel)
      }

      detectedRoots.set(cwd, copy?.root ?? null)
    }

    const detected = cwd === toplevel ? cwd : (detectedRoots.get(cwd) ?? null)

    return [...new Set([toplevel, Access.liveRootOf(cwd, detected, toplevel)])]
  }

  const rowNamed = (file: Git.FileStat): Access.NamedFile => ({
    path: file.path,
    renamedFrom: file.renamedFrom,
    isTurnFile: false,
    ...(elsewhere !== null && { under: elsewhere }),
  })

  const turnFileNamed = (path: string): Access.NamedFile => ({
    path,
    renamedFrom: null,
    isTurnFile: true,
  })

  const hiddenAmong = async (
    engine: Host,
    names: readonly Access.NamedFile[],
  ) =>
    Access.hiddenOf(
      engine,
      names,
      names.length === 0 ? null : await rootsOf(engine).catch(() => null),
    )

  /**
   * Asks about the rows, the source's turn and the armed file, and answers
   * how to lay them into a model: only a file that was answered for draws,
   * so a turn other than the source's holds no files until it is picked.
   *
   * @param engine the bound host
   * @param rows every row of the fetch
   * @param all the transcript's turns
   * @param source the source to be drawn
   */
  async function screened(
    engine: Host,
    rows: readonly Git.FileStat[],
    all: readonly Turns.TurnDiff[],
    source: PaneState.Source,
  ): Promise<(onto: PaneState.PaneModel) => PaneState.PaneModel> {
    const picked = all.find(
      turn => source.kind === 'turn' && turn.index === source.index,
    )

    const asked = armed
    const rowNames = rows.map(rowNamed)
    const turnNames = (picked?.files ?? []).map(one => turnFileNamed(one.path))
    const names = [...rowNames, ...turnNames, ...(asked ? [asked] : [])]

    const hidden = await hiddenAmong(engine, names)

    const whyOf = (named: readonly Access.NamedFile[]) =>
      new Map(
        named
          .filter(one => hidden.has(one))
          .map(one => [one.path, hidden.get(one)]),
      )

    const hiddenRows = whyOf(rowNames)
    const hiddenInTurn = whyOf(turnNames)
    const left = rows.filter(file => hiddenRows.has(file.path))
    const denied = left.filter(file => hiddenRows.get(file.path) === 'denied')

    const deniedCount = [...hiddenInTurn.values()].filter(
      why => why === 'denied',
    ).length

    isRetryDue = [...hidden.values()].includes('unknown')
    hasUntold = [...hidden.values()].includes('untold')

    for (const path of hiddenRows.keys()) {
      bodyLoads.delete(path)
    }

    if (asked && armed === asked && hidden.has(asked)) {
      void recheckArmed(engine)
    }

    return onto => ({
      ...onto,
      data: onto.data && {
        ...onto.data,
        files: rows.filter(file => !hiddenRows.has(file.path)),
      },
      isLoading: false,
      denied: onto.data ? denied : [],
      unchecked: onto.data ? left.filter(file => !denied.includes(file)) : [],
      bodies: new Map(
        [...onto.bodies].filter(([path]) => !hiddenRows.has(path)),
      ),
      turns: all.map(turn =>
        turn === picked
          ? {
              ...turn,
              files: turn.files.filter(file => !hiddenInTurn.has(file.path)),
              deniedCount,
              uncheckedCount: hiddenInTurn.size - deniedCount,
            }
          : { ...turn, files: [] },
      ),
    })
  }

  const keptRows = () => [
    ...(model.data?.files ?? []),
    ...model.denied,
    ...model.unchecked,
  ]

  /**
   * Takes what the pane holds off show until it is answered for again.
   */
  function veil() {
    const { data, unchecked } = model

    isRetryDue = true

    model = {
      ...model,
      isLoading: true,
      data: data && { ...data, files: [] },
      unchecked: [...unchecked, ...(data?.files ?? [])],
      turns: model.turns.map(turn => ({
        ...turn,
        files: [],
        uncheckedCount: (turn.uncheckedCount ?? 0) + turn.files.length,
      })),
    }
  }

  /**
   * Veils the pane and waits a bounded time for its answers, never for a
   * refresh under way, which lays its own rows.
   *
   * @param engine the bound host
   */
  async function askAgain(engine: Host): Promise<void> {
    veil()

    if (model.data !== null && !isRefreshing) {
      await Access.withinTime(engine, showSource(engine), undefined)
    }
  }

  /**
   * Draws a source once its files, and the rows already held, are answered
   * for again. A refresh under way is waited out: it lays its own rows.
   *
   * @param engine the bound host
   * @param source the source to draw; the last one picked when not given
   */
  async function showSource(
    engine: Host,
    source = wanted ?? model.source,
  ): Promise<void> {
    const pick = (picks += 1)

    wanted = source

    for (;;) {
      while (isRefreshing) {
        await reading
      }

      const { data } = model
      const all = turns
      const laid = await screened(engine, keptRows(), all, source)

      if (pick !== picks) {
        return
      }

      if (!isRefreshing && model.data === data && turns === all) {
        wanted = null
        model = { ...laid(model), source }
        void loadBodies(engine, true).catch(() => undefined)
        redraw(engine)

        return
      }
    }
  }

  async function loadBodies(
    engine: Host,
    isScreened = false,
  ): Promise<boolean> {
    const { data } = model
    const pinned = backend

    if (!data || !pinned) {
      bodyStamp = null
      bodyBase = null
      bodyLoads.clear()
      model = { ...model, bodies: PaneState.NO_BODIES }

      return false
    }

    const stamp = bodyStampOf(data)
    const isNewBase = data.baseRef !== bodyBase

    if (stamp !== bodyStamp) {
      bodyStamp = stamp
      bodyLoads.clear()
    }

    if (isNewBase) {
      bodyBase = data.baseRef
      model = { ...model, bodies: PaneState.NO_BODIES }
      redraw(engine)
    }

    return fetchBodies(engine, pinned, data, isScreened)
  }

  const bodyStampOf = (data: Git.DiffData) => `${generation}|${data.baseRef}`

  async function fetchBodies(
    engine: Host,
    pinned: Backend.Backend,
    data: Git.DiffData,
    isScreened: boolean,
  ): Promise<boolean> {
    const stamp = bodyStampOf(data)

    const files = drawnFilesOf(model).filter(file => !bodyLoads.has(file.path))

    for (const file of files) {
      bodyLoads.add(file.path)
    }

    const names = isScreened ? [] : files.map(rowNamed)

    if (names.length > 0 && (await hiddenAmong(engine, names)).size > 0) {
      for (const file of files) {
        bodyLoads.delete(file.path)
      }

      void showSource(engine).catch(() => undefined)

      return false
    }

    const read = await pinned.fetchHunks(data, files)
    const isCurrent = bodyStamp === stamp && read.size > 0

    if (isCurrent) {
      model = { ...model, bodies: new Map([...model.bodies, ...read]) }
      redraw(engine)
    }

    return [...read.values()].includes(null)
  }

  function keepBaseline() {
    const pinned = backend

    if (!pinned || polled.headKey !== '') {
      return
    }

    void pinned
      .headKeyOf()
      .catch(() => '')
      .then(key => {
        const isFirst = backend === pinned && polled.headKey === ''

        if (isFirst) {
          polled.headKey = key
        }
      })
  }

  /**
   * Asks again about what went unanswered, and about everything on the two
   * polls after the rules change (they may take hold after they are saved)
   * or after a prompt sent while no tool could answer.
   *
   * @param engine the bound host
   */
  async function recheck(engine: Host): Promise<void> {
    const key = await engine.rulesKey().catch(() => '')

    if (key !== rulesKey) {
      rulesKey = key
      rechecksDue = 2
    }

    const isDue = rechecksDue > 0 || isRetryDue

    if (isDue && !isRefreshing && wanted === null) {
      rechecksDue = Math.max(0, rechecksDue - 1)
      await showSource(engine)
    }
  }

  function startPoll(engine: Host, pinned: Backend.Backend) {
    if (polled.toplevel === pinned.repository.toplevel) {
      return
    }

    stopPoll()
    polled.toplevel = pinned.repository.toplevel
    polled.headKey = ''
    pollWhileSeen(engine)
  }

  function stopPoll() {
    timers.get('poll')?.cancel()
    timers.delete('poll')
  }

  function pollWhileSeen(engine: Host) {
    const pinned = backend

    if (!pinned || !isPaneSeen() || timers.has('poll')) {
      return
    }

    const readHeadKey = () => pinned.headKeyOf().catch(() => '')

    timers.set(
      'poll',
      engine.every(Limits.HEAD_POLL_MS, () => {
        if (isRefreshQueued && !isRefreshing) {
          void endOverdueRest(engine)
        }

        void recheck(engine).catch(() => undefined)
        void findRepositories(engine)

        void readHeadKey().then(key => {
          const hasMoved = polled.headKey !== '' && key !== polled.headKey

          polled.headKey = key

          if (hasMoved) {
            scheduleRefresh(engine)
          }
        })
      }),
    )
  }

  /**
   * One read of the diff, covering every change seen before it starts. A call
   * made during a read is kept as one later read. So is a call made during
   * the wait after a slow read (refreshRestOf), unless `isAsked`.
   *
   * @param engine the bound host
   * @param isAsked skips that wait: true when someone is waiting on this read,
   *   such as an opening pane
   */
  async function refresh(engine: Host, isAsked = false): Promise<void> {
    if (!backend && probing) {
      return
    }

    const isHeld = isRefreshing || (timers.has('rest') && !isAsked)

    if (isHeld) {
      isRefreshQueued = true
      isQueuedAsked ||= isAsked

      if (!isRefreshing) {
        void endOverdueRest(engine)
      }

      return
    }

    isRefreshing = true

    let settle = (): void => undefined

    reading = new Promise(resolve => {
      settle = resolve
    })

    isRefreshQueued = false
    isQueuedAsked = false
    timers.get('refresh')?.cancel()
    timers.delete('refresh')

    const record = Record.recorderOf(engine)
    const pinned = backend
    const shown = elsewhere
    const { epoch } = pin
    const startedMs = await engine.now().catch(() => null)

    let readKind: Git.FetchOutcome['kind'] | null = null
    let fetchedMs: number | null = null

    const fetched = async () => {
      const outcome: Git.FetchOutcome = pinned
        ? await pinned.fetchDiff(model.requestedMode)
        : { kind: 'no-repository' }

      return { outcome, endedMs: await engine.now().catch(() => null) }
    }

    try {
      model = { ...model, isLoading: model.isLoading || model.data === null }

      void findRepositories(engine)

      const [read, messages] = await Promise.all([
        fetched(),
        engine.messages().catch((): SessionMessage[] => []),
      ])

      const { outcome } = read

      fetchedMs = read.endedMs

      const all = Turns.turnDiffsOf(messages)

      const laid = await screened(
        engine,
        outcome.kind === 'data' ? outcome.data.files : keptRows(),
        all,
        model.source,
      )

      // Rows may have been checked as files of a repository shown in between.
      if (shown !== elsewhere || epoch !== pin.epoch) {
        return
      }

      turns = all
      model = laid(PaneState.afterFetch(model, { outcome, messages }))
      readKind = outcome.kind

      switch (outcome.kind) {
        case 'no-repository':
          break
        case 'unavailable':
          record.mark(Record.FEATURES.read, {
            kind: 'sad',
            reason: 'git_diff_failed',
          })

          break
        case 'data':
          generation += 1

          break
      }

      const hasHunksFailed = await loadBodies(engine, true)

      if (outcome.kind === 'data') {
        record.mark(
          Record.FEATURES.read,
          hasHunksFailed
            ? { kind: 'sad', reason: 'git_hunks_failed' }
            : { kind: 'ok' },
        )
      }
    } catch (error) {
      record.mark(Record.FEATURES.read, {
        kind: 'sad',
        reason: 'git_diff_threw',
      })

      throw error
    } finally {
      const endedMs = await engine.now().catch(() => null)
      const gitEndedMs = fetchedMs ?? endedMs

      const tookMs =
        startedMs === null || gitEndedMs === null ? 0 : gitEndedMs - startedMs

      isRefreshing = false
      settle()

      if (epoch === pin.epoch) {
        rest(engine, tookMs, readKind, endedMs ?? fetchedMs)
      }

      redraw(engine)
      runQueued(engine)
    }
  }

  /**
   * Starts the wait after a read (refreshRestOf). A failed git run does not say
   * why, so a read that got nothing counts as timed out once it ran for
   * GIT_TIMEOUT_MS.
   *
   * @param engine the bound host
   * @param tookMs how long the file listing ran (Backend.fetchDiff, not the
   *   hunk loads)
   * @param kind what it read, or null when it threw
   * @param endedMs when the refresh ended, or null if the clock failed
   */
  function rest(
    engine: Host,
    tookMs: number,
    kind: Git.FetchOutcome['kind'] | null,
    endedMs: number | null,
  ) {
    const isTimedOut = kind !== 'data' && tookMs >= Limits.GIT_TIMEOUT_MS

    timedOutRefreshes = isTimedOut ? timedOutRefreshes + 1 : 0
    timers.get('rest')?.cancel()
    timers.delete('rest')

    const restMs = refreshRestOf(tookMs, timedOutRefreshes)

    if (restMs === 0) {
      askKeptOpen(engine)

      return
    }

    const timer = engine.after(restMs, () => {
      if (timers.get('rest') === timer) {
        endRest(engine)
      }
    })

    timers.set('rest', timer)
    restDueMs = endedMs === null ? null : endedMs + restMs
  }

  function endRest(engine: Host) {
    timers.delete('rest')
    runQueued(engine)
    askKeptOpen(engine)
  }

  function askKeptOpen(engine: Host) {
    if (isOpenAskKept) {
      isOpenAskKept = false
      void openOnFirstEdit(engine).catch(() => undefined)
    }
  }

  /**
   * Ends a wait whose time has passed but whose timer never fired because the
   * host refused it, so a refused timer cannot hold reads for the whole
   * session.
   *
   * @param engine the bound host
   */
  async function endOverdueRest(engine: Host) {
    const timer = timers.get('rest')
    const dueMs = restDueMs
    const nowMs = await engine.now().catch(() => null)

    const isOverdue =
      timer !== undefined &&
      timers.get('rest') === timer &&
      dueMs !== null &&
      nowMs !== null &&
      nowMs >= dueMs

    if (isOverdue) {
      endRest(engine)
    }
  }

  /**
   * Starts the read kept while a read ran or a wait held it: at once if it
   * skips the wait, otherwise after the debounce once the wait ends. A read
   * that does not skip the wait is dropped if the pane has closed.
   *
   * @param engine the bound host
   */
  function runQueued(engine: Host) {
    if (!isRefreshQueued || isRefreshing) {
      return
    }

    const isAsked = isQueuedAsked
    const isResting = timers.has('rest')

    if (isResting && !isAsked && isPaneOpen) {
      return
    }

    isRefreshQueued = false
    isQueuedAsked = false

    if (isAsked) {
      void refresh(engine, true)
    } else if (isPaneOpen) {
      scheduleRefresh(engine)
    }
  }

  function scheduleRefresh(engine: Host): void {
    timers.get('refresh')?.cancel()

    const timer = engine.after(Limits.REFRESH_DEBOUNCE_MS, () => {
      if (timers.get('refresh') !== timer) {
        return
      }

      timers.delete('refresh')
      void refresh(engine)
    })

    timers.set('refresh', timer)
  }

  async function markShown(
    engine: Host,
    trigger: (typeof Record.SHOWN_TRIGGERS)[number],
  ): Promise<void> {
    const sessionId = await engine.sessionId().catch(() => null)

    if (sessionId !== null && sessionId !== shownSessionId) {
      shownSessionId = sessionId
      Record.recorderOf(engine).shown(trigger, Record.widthBucketOf(columns))
    }
  }

  async function showKept(
    engine: Host,
    trigger: (typeof Record.SHOWN_TRIGGERS)[number],
  ): Promise<void> {
    await markShown(engine, trigger)
    await pinBackend(engine)
    keepBaseline()
    pollWhileSeen(engine)
    void refresh(engine, true)
  }

  /**
   * @param root null for the repository that the session started in
   */
  function turnTo(root: string | null) {
    elsewhere = root

    model = {
      ...PaneState.afterRepositoryPick(model, repositoriesOf()),
      armedPath:
        armed && armed.under === (root ?? undefined) ? armed.path : null,
    }
  }

  async function showRepository(engine: Host, root: string): Promise<void> {
    chosenRoot = root
    leaveRepository()
    turnTo(root === homeRoot ? null : root)

    Record.recorderOf(engine).mark(Record.FEATURES.repositorySwitch, {
      kind: 'ok',
    })

    redraw(engine)

    const { epoch } = pin

    await pinBackend(engine)

    if (epoch === pin.epoch) {
      await showKept(engine, 'manual')
    }
  }

  async function openPane(
    engine: Host,
    trigger: (typeof Record.SHOWN_TRIGGERS)[number],
    closesBefore = personCloses,
  ): Promise<OpenOutcome.OpenOutcome> {
    const isUnasked = trigger === 'auto_open'
    const epochBefore = pin.epoch

    /**
     * An open nobody asked for decides on a read it starts itself. A read
     * already running (a refresh started now would only queue behind it) may
     * predate the latest edit or a /resume, so it is waited out first.
     */
    while (isUnasked && isRefreshing) {
      await reading
    }

    const isOvertaken =
      isPaneOpen || pin.epoch !== epochBefore || personCloses !== closesBefore

    if (isUnasked && isOvertaken) {
      return 'withdrawn'
    }

    const isDialog = model.isFullscreen === false

    model = {
      ...model,
      selectedPath: null,
      dialogView: 'list',
      place: { ...model.place, top: 0, listStart: 0 },
    }

    if (isDialog) {
      await askAgain(engine)
    } else {
      veil()
    }

    dialogRows = isDialog ? Views.dialogRowsOf(model, dialogColumns) : null

    const landedBefore = landed
    const generationBefore = generation

    if (!isDialog) {
      await refresh(engine, true).catch(() => undefined)
    }

    /**
     * generation moves only when a read returns data (a failed read keeps the
     * old list), so an unasked open shows a fresh list with a file in it.
     */
    const { data } = model

    const isShowable =
      generation !== generationBefore &&
      pin.epoch === epochBefore &&
      !isPaneOpen &&
      personCloses === closesBefore &&
      data !== null &&
      PaneState.headerTotalsOf(
        data,
        PaneState.partitionOf(
          data.files,
          model.isNoiseShown ? 'shown' : 'hidden',
          model,
        ),
      ).filesCount > 0

    if (isUnasked && !isShowable) {
      return 'withdrawn'
    }

    engine.invalidate()

    const opened = await engine.openPane(
      isDialog
        ? { ...dialogPane(), focus: true }
        : { id: Names.PANE_ID, title: Names.PANE_TITLE },
    )

    const outcome = OpenOutcome.openOutcomeOf(opened)

    if (outcome === 'withdrawn') {
      await engine.closePane({ id: Names.PANE_ID }).catch(() => undefined)

      return outcome
    }

    isPaneOpen = true
    keepBaseline()

    if (!isDialog && outcome !== 'awaited') {
      void engine.registerCommand(DOCKED_COMMAND_SPEC).catch(() => undefined)
    }

    if (outcome === 'awaited') {
      awaited = trigger
    } else {
      pollWhileSeen(engine)
      await markShown(engine, trigger)
    }

    const isStale = isDialog || landed !== landedBefore

    if (isStale) {
      void refresh(engine, true)
    }

    return outcome
  }

  async function closePane(engine: Host): Promise<void> {
    await engine.closePane({ id: Names.PANE_ID })
    isPaneOpen = false
    awaited = null
    stopPoll()
  }

  function markTabSwitch(engine: Host, tab: (typeof Record.TABS)[number]) {
    Record.recorderOf(engine).mark(Record.FEATURES.tabSwitch, {
      kind: 'ok',
      props: { tab: { value: tab, of: Record.TABS } },
    })
  }

  async function openOnFirstEdit(engine: Host): Promise<void> {
    const isTaken = () => isPaneOpen || hasAutoOpened

    // Nobody trusted a repository that appeared after the start, so it waits for /diff.
    if (isTaken() || hasStartedOutsideRepository) {
      return
    }

    /**
     * An ask after one that did not open the pane reads the repository again,
     * so it waits like a read an edit or command causes. Asks made during the
     * wait become one ask when it ends.
     */
    if (isAutoOpenPending && timers.has('rest')) {
      isOpenAskKept = true
      void endOverdueRest(engine)

      return
    }

    isOpenAskKept = false

    const closesBefore = personCloses
    const preference = await engine.storeGet(Names.STORE_OPEN_KEY)
    const isKeptOpen = preference === true

    const floor = isKeptOpen
      ? Limits.OPEN_MIN_COLUMNS
      : Limits.AUTO_OPEN_MIN_COLUMNS

    const hasRoom =
      preference !== false &&
      model.isFullscreen === true &&
      columns !== null &&
      columns >= floor

    if (!hasRoom || isTaken()) {
      return
    }

    // Kept open before, the person has asked for it here too.
    const isUnwelcome =
      !isKeptOpen && (await engine.isMainScreenChosen().catch(() => false))

    if (isUnwelcome || isTaken()) {
      return
    }

    const isCheckpointed = await engine.isCheckpointing().catch(() => true)

    if (!isCheckpointed || isTaken()) {
      return
    }

    await pinBackend(engine)

    if (!backend || isTaken()) {
      return
    }

    const landedBefore = landed
    const { epoch } = pin

    hasAutoOpened = true

    const outcome = await openPane(engine, 'auto_open', closesBefore).catch(
      (): OpenOutcome.OpenOutcome => 'withdrawn',
    )

    /**
     * After a /clear or /resume, hasAutoOpened and any retry belong to the new
     * conversation, which reset hasAutoOpened and may have started an attempt
     * of its own.
     */
    if (pin.epoch !== epoch) {
      return
    }

    hasAutoOpened = outcome !== 'withdrawn'
    isAutoOpenPending = !hasAutoOpened

    /**
     * An edit or shell command that landed during the attempt may have given
     * the diff something to list, and a main-loop edit that arrived then
     * returned early at the isTaken check above, so try again.
     */
    if (!hasAutoOpened && landed !== landedBefore) {
      await openOnFirstEdit(engine)
    }
  }

  async function openOnRestore(engine: Host): Promise<void> {
    hasRestoredEdits = Turns.hasEditedTurn(
      await engine.messages().catch((): SessionMessage[] => []),
    )

    if (hasRestoredEdits) {
      await openOnFirstEdit(engine)
    }
  }

  function disarm(engine: Host) {
    armed = null
    model = { ...model, armedPath: null }
    engine.status(undefined)
  }

  async function chooseRepository(engine: Host, at: number): Promise<void> {
    const repository = model.repositories[at]

    if (repository?.isShown && model.source.kind === 'turn') {
      actionsOf(engine).chooseSource('current')
    }

    if (!repository || repository.isShown) {
      return
    }

    const isOnTab = heldKey?.startsWith('repository ')
    const tab = isOnTab ? `repository ${at}` : null
    const isDialog = model.placement === 'inline'
    const showing = showRepository(engine, repository.root)
    const { epoch } = pin

    if (!isDialog) {
      await Promise.all([showing, tab && engine.focus(tab)])

      return
    }

    await showing

    // A dialog has neither tabs nor files until it has read them.
    while (isRefreshing) {
      await reading
    }

    if (epoch !== pin.epoch) {
      return
    }

    const [first] = Views.dialogEntriesOf(model)
    const next = tab ?? (first && Views.fileKeyOf(first))

    await (next && engine.focus(next))
  }

  const actionsOf = (engine: Host): Views.PaneActions => ({
    selectFile: path => {
      const isDocked = model.placement === 'dock'

      model = {
        ...model,
        selectedPath: path,
        dialogView: isDocked ? model.dialogView : 'detail',
        place: isDocked ? Views.placeAtFile(model, path) : model.place,
      }

      void loadBodies(engine).catch(() => undefined)
      redraw(engine)
    },
    scrollList: delta => {
      model = { ...model, place: Views.listScrolledBy(model, delta) }
      redraw(engine)
    },
    toggleNoise: () => {
      model = { ...model, isNoiseShown: !model.isNoiseShown }
      void loadBodies(engine)
      redraw(engine)
    },
    togglePreSession: () => {
      model = { ...model, isPreSessionShown: !model.isPreSessionShown }
      void loadBodies(engine)
      redraw(engine)
    },
    cycleBase: () => {
      const { baseModes, requestedMode } = model

      const mode =
        baseModes[(baseModes.indexOf(requestedMode) + 1) % baseModes.length] ??
        requestedMode

      if (mode === requestedMode) {
        return
      }

      model = { ...model, requestedMode: mode }

      Record.recorderOf(engine).mark(Record.FEATURES.baseSwitch, {
        kind: 'ok',
        props: { mode: { value: mode, of: model.baseModes } },
      })

      const toplevel = model.data?.repository.toplevel

      if (toplevel !== undefined) {
        void engine
          .storeSet(Names.baseStoreKeyOf(toplevel), mode)
          .catch(() => undefined)
      }

      void refresh(engine, true)
      redraw(engine)
    },
    chooseRepository: at =>
      void chooseRepository(engine, at).catch(() => undefined),
    chooseSource: value => {
      const index = Number(value)
      const isTurn = value !== 'current' && Number.isInteger(index)

      const source: PaneState.Source = isTurn
        ? { kind: 'turn', index }
        : { kind: 'current' }

      model = {
        ...model,
        ...(!isTurn && { source }),
        selectedPath: null,
        dialogView: 'list',
      }

      redraw(engine)
      void showSource(engine, source).catch(() => undefined)
    },
    toggleAsk: path => {
      if (PaneState.pickedTurnOf(model)) {
        return
      }

      if (model.armedPath === path) {
        pressed = null
        disarm(engine)
        redraw(engine)

        return
      }

      if (pressed?.path === path) {
        pressed = null

        return
      }

      arming = arm(engine, path).catch(() => undefined)
    },
  })

  function refuse(engine: Host, path: string, why: 'denied' | 'unsure') {
    if (model.armedPath === path) {
      disarm(engine)
    }

    const refused = Names.askRefusedTextOf(Views.sanitizeName(path), why)
    const kept = armed && Views.sanitizeName(armed.path)

    engine.status(
      kept ? `${refused}; ${kept} still rides your next prompt` : refused,
    )

    redraw(engine)

    if (why === 'denied') {
      void showSource(engine).catch(() => undefined)
    }
  }

  const refusalOf = (engine: Host, file: Access.NamedFile) =>
    rootsOf(engine)
      .then(roots => Access.askRefusalOf(engine, file, roots))
      .catch(() => 'unsure' as const)

  async function recheckArmed(engine: Host): Promise<void> {
    const asked = armed
    const why = asked && (await refusalOf(engine, asked))

    if (asked && why && armed === asked && carrying !== asked) {
      disarm(engine)
      refuse(engine, asked.path, why)
    }
  }

  async function arm(engine: Host, path: string): Promise<void> {
    const press = { path }

    pressed = press

    const row = model.data?.files.find(file => file.path === path)
    const named = row && rowNamed(row)

    const asked = Ask.armedAskOf(
      path,
      model.bodies.get(path)?.hunks ?? [],
      model.words.toldOf?.(path),
    )

    const why = named ? await refusalOf(engine, named) : 'unsure'

    if (press !== pressed) {
      return
    }

    pressed = null

    if (why || !named) {
      refuse(engine, path, why ?? 'unsure')

      return
    }

    armed = { ...asked, ...named }
    model = { ...model, armedPath: path }

    engine.status(
      `${Views.sanitizeName(path)} rides your next prompt (press ` +
        `asked ✓ to drop it)`,
    )

    redraw(engine)
  }

  async function startedAtOf(engine: Host): Promise<number | null> {
    const startedAt: unknown = await engine.startedAt().catch(() => undefined)

    return typeof startedAt === 'number' ? startedAt : null
  }

  async function bind(engine: Host, cwd: string): Promise<void> {
    sessionStartMs = (await startedAtOf(engine)) ?? (await engine.now())
    const copy = await engine.detect({ path: cwd }).catch(() => undefined)

    pin.cwd = copy?.vcs === 'git' ? copy.root : cwd
    pin.mainRoot = copy?.mainRoot ?? ''
    hasStartedOutsideRepository = copy === null

    if (copy !== undefined) {
      detectedRoots.set(cwd, copy?.root ?? null)
    }

    try {
      await engine.registerCommand(COMMAND_SPEC)
      host = engine
    } catch (error) {
      const reason = messageOf(error)

      if (!Names.BUILTIN_HOLDS_PATTERN.test(reason)) {
        engine.uiLog(Names.registerFailedTextOf(Views.sanitizeName(reason)))
      }
    }
  }

  on('session.start', async ($, e, next) => {
    await bind(
      {
        now: () => $.clock.now(),
        after: (ms, fn) => $.clock.after(ms, fn),
        every: (ms, fn) => $.clock.every(ms, fn),
        run: (argv, init) => $.process.run(argv, init),
        stat: path => $.fs.stat(path),
        resolve: path => $.fs.stat(path, { resolve: true }),
        checkRead: (tool, path) =>
          $.tool.check({
            tool,
            input:
              tool === 'Read' ? { file_path: path } : { pattern: 'x', path },
          }),
        rulesKey: async () =>
          JSON.stringify((await $.settings.read()).permissions ?? null),
        cwd: () => $.session.cwd(),
        root: () => $.session.root(),
        addedFolders: async () => {
          const { value } = await $.state.get({
            plugin: 'engine',
            key: 'rules',
          })

          return (value?.directories ?? []).map(one => one.path)
        },
        homeFolder: () => $.env.get('HOME'),
        listDir: path => $.fs.list(path),
        readFile: path => $.fs.read(path),
        detect: async input => $.vcs.detect(input),
        diff: async input => $.vcs.diff(input),
        storeGet: key => $.store.get(key),
        storeSet: (key, value) => $.store.set(key, value),
        isCheckpointing: async () =>
          isCheckpointing(
            await $.settings.read(),
            await $.env.get('CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING'),
          ),
        isMainScreenChosen: async () =>
          (await $.env.get('CLAUDE_CODE_SESSION_KIND')) === 'bg' &&
          (await $.settings.read()).tui === 'default',
        messages: () => $.session.messages(),
        invalidate: () => $.ui.invalidate('ui.render'),
        focus: key => $.ui.focus({ requestId: Names.PANE_ID, key }),
        status: text => $.ui.status(text),
        uiLog: text => $.ui.log(text),
        openPane: pane => $.ui.open(pane),
        closePane: pane => $.ui.close(pane),
        registerCommand: spec => $.command.register({ ...spec, name: 'diff' }),
        sessionId: () => $.session.id(),
        startedAt: () =>
          $.session
            .usage()
            .then(usage => (isRecord(usage) ? usage.startedAt : undefined)),
        mark: entry => $.telemetry.mark(entry),
        log: entry => $.telemetry.log(entry),
      },
      e.cwd,
    )

    if (host) {
      void openOnRestore(host).catch(() => undefined)
    }

    return next(e)
  })

  on('ui.render', { component: 'PromptHint' }, ($, e, next) => {
    if (isOnPaneSurface(e)) {
      const { viewport } = e

      const isFirstMeasure = columns === null && viewport?.columns !== undefined

      columns = viewport?.columns ?? columns

      model = {
        ...model,
        isFullscreen: viewport?.isFullscreen ?? model.isFullscreen,
      }

      if (isFirstMeasure && hasRestoredEdits && host) {
        void openOnFirstEdit(host).catch(() => undefined)
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== Names.PANE_ID || !host || !isOnPaneSurface(e)) {
      return next(e)
    }

    const { Box, Text, Button, Select, Code } = await $.ui.resolve(e)

    columns = e.viewport?.columns ?? columns

    if (awaited !== null) {
      const trigger = awaited

      awaited = null
      await askAgain(host)
      void showKept(host, trigger).catch(() => undefined)
    }

    /**
     * The model lays out two seats; a widget, or a seat this build has not
     * heard of, gets the dock's.
     */
    const placement = e.props.placement === 'inline' ? 'inline' : 'dock'

    /**
     * A seat that changed since the last drawing lists other rows, whose
     * bodies are read once.
     *
     * The model takes the new seat in this same pass, so the drawing that
     * read asks for finds the seat unchanged.
     */
    const isReseated = placement !== model.placement

    model = {
      ...model,
      placement,
      place: {
        ...model.place,
        columns: Math.max(
          1,
          e.props.bodyColumns - Limits.PANE_RIGHT_PAD_COLUMNS,
        ),
        rows: e.props.scroll.bodyRows,
      },
    }

    if (isReseated) {
      void loadBodies(host).catch(() => undefined)
    }

    // The dialog's tabs wrap, so a new width can change its height.
    if (placement === 'inline') {
      dialogColumns = e.props.bodyColumns
      fitDialog(host)
    }

    return Views.paneView(
      {
        ui: { Box, Text, Button, Select, Code },
        actions: actionsOf(host),
        columns: e.props.bodyColumns,
        rows: e.props.scroll.bodyRows,
        isTerminal: e.surface === 'terminal',
        hasCloseHint:
          placement === 'dock' &&
          e.surface === 'terminal' &&
          !e.props.isFocused &&
          !e.props.isPromptCovered,
      },
      model,
      { placement, terminalColumns: columns },
    )
  })

  on('command.run', { command: 'diff' }, async ($, e, next) => {
    if (!host) {
      return next(e)
    }

    /**
     * Runs typed during a turn can overlap. One that starts before the last
     * has finished would toggle from a state about to change, so it is dropped.
     */
    if (isToggling) {
      return {}
    }

    isToggling = true

    try {
      return await togglePane(host, e.presentation)
    } finally {
      isToggling = false
    }
  })

  async function togglePane(
    engine: Host,
    presentation: Args<'command.run'>['presentation'],
  ): Promise<ResultOf['command.run']> {
    if (!isPaneOpen) {
      if (model.unknownReason !== null) {
        unpin()
        ownBackend = null
        model = { ...model, unknownReason: null }
      }

      searched = null

      // The folder that the session started in may be in a repository by now.
      if (elsewhere !== null && homeRoot === null) {
        leaveRepository()
        turnTo(null)
      }

      const isAnswered =
        (await pinBackend(engine, true)) || (await pinBackend(engine, true))

      if (!backend && isAnswered) {
        const messages = await engine
          .messages()
          .catch((): SessionMessage[] => [])

        noteEdits(filesIn(Turns.turnDiffsOf(messages)))
        await findRepositories(engine)
        turnTo(others.find(root => root === chosenRoot) ?? others[0] ?? null)
        await (elsewhere && pinBackend(engine, true))
      }

      if (!backend) {
        return {
          text: isAnswered
            ? Names.NOT_IN_REPOSITORY_TEXT
            : Names.GIT_UNANSWERED_TEXT,
        }
      }
    }

    const { isFullscreen } = presentation

    columns = presentation.columns
    model = { ...model, isFullscreen }

    const toggle = PaneToggle.paneToggleOf({
      isOpen: isPaneOpen,
      columns: isFullscreen ? columns : null,
    })

    if (toggle === 'too-narrow') {
      return { text: Names.RESIZE_TERMINAL_TEXT }
    }

    const isOpening = toggle === 'open'

    if (!isOpening) {
      personCloses += 1
      hasAutoOpened = true
    }

    // A menu that came after the files would take the keyboard from them.
    if (isOpening && !isFullscreen) {
      await findRepositories(engine)
    }

    const outcome = isOpening
      ? await openPane(engine, 'manual')
      : await closePane(engine).then(() => 'placed' as const)

    if (outcome === 'withdrawn') {
      return { text: Names.RESIZE_TERMINAL_TEXT }
    }

    if (outcome === 'awaited') {
      return { text: Names.AWAITS_SURFACE_TEXT }
    }

    if (!isFullscreen) {
      return isOpening ? {} : { text: Names.DIALOG_DISMISSED_TEXT }
    }

    markTabSwitch(engine, isOpening ? 'diff' : 'convo')

    await engine
      .storeSet(Names.STORE_OPEN_KEY, isOpening)
      .catch(() => undefined)

    return {
      text: isOpening ? Names.PANEL_SHOWN_TEXT : Names.PANEL_HIDDEN_TEXT,
    }
  }

  on('ui.close', { id: Names.PANE_ID }, async ($, e, next) => {
    const isBack =
      e.origin.kind === 'person' &&
      model.placement === 'inline' &&
      model.dialogView === 'detail'

    if (isBack && host) {
      model = { ...model, dialogView: 'list' }
      redraw(host)

      dialogRows = Views.dialogRowsOf(model, dialogColumns)

      void host
        .openPane({ ...dialogPane(), focus: true })
        .catch(() => undefined)

      return { deny: 'back to the file list' }
    }

    const result = await next(e)
    const isClosed = result.deny === undefined
    const isPersons = isClosed && e.origin.kind === 'person'

    if (isClosed) {
      isPaneOpen = false
      awaited = null
      stopPoll()
    }

    if (isPersons) {
      personCloses += 1
      hasAutoOpened = true
    }

    const isDocking = model.isFullscreen !== false

    if (isPersons && host && isDocking) {
      markTabSwitch(host, 'convo')
      await host.storeSet(Names.STORE_OPEN_KEY, false).catch(() => undefined)
    }

    return result
  })

  on('ui.focus', { plugin: Names.PLUGIN_NAMES }, ($, e, next) => {
    heldKey = e.element

    const isListed =
      model.placement === 'inline' && model.dialogView === 'list' && host

    const focus = isListed ? Views.dialogFocusOf(model, e.element) : null

    if (focus === 'stay') {
      return {}
    }

    if (!focus || !host) {
      return next(e)
    }

    model = { ...model, selectedPath: focus.selectedPath }
    void loadBodies(host).catch(() => undefined)
    fitDialog(host)
    host.invalidate()

    return next({ ...e, element: focus.landing })
  })

  on('ui.scroll', { requestId: Names.PANE_ID }, ($, e, next) => {
    const isOwnBody = e.origin.kind === 'person' && model.placement === 'dock'

    if (!isOwnBody || !host) {
      return next(e)
    }

    const isOverList = Views.isWheelOverList(model, e)

    model = {
      ...model,
      place: isOverList
        ? Views.listScrolledBy(model, e.by)
        : Views.bodyScrolledBy(model, e),
    }

    host.invalidate()

    return {}
  })

  on(
    'ui.key',
    { requestId: Names.PANE_ID, key: ['left', 'right'] },
    ($, e, next) => {
      const { repositories } = model
      const isBound = e.ctrl || e.meta || e.shift || e.action !== undefined

      if (!host || repositories.length === 0 || isBound) {
        return next(e)
      }

      const shownAt = repositories.findIndex(one => one.isShown)
      const step = e.key === 'left' ? repositories.length - 1 : 1

      actionsOf(host).chooseRepository((shownAt + step) % repositories.length)

      return {}
    },
  )

  on('command.run', { command: ['clear', 'resume'] }, async ($, e, next) => {
    const result = await next(e)

    if (!host) {
      return result
    }

    const isResume = e.command === 'resume'
    const isKeptOpen = isPaneSeen() && !isResume

    if (isPaneOpen && isResume) {
      await closePane(host).catch(() => undefined)
    }

    if (!isKeptOpen && elsewhere !== null) {
      turnTo(null)
    }

    ownBackend = null
    chosenRoot = null
    editedFolders.clear()
    leaveRepository()
    disarm(host)
    hasAutoOpened = false
    isAutoOpenPending = false
    isOpenAskKept = false
    hasRestoredEdits = false
    turns = []
    model = PaneState.afterNewSession(model)

    sessionStartMs =
      (await startedAtOf(host)) ??
      (isResume ? sessionStartMs : await host.now())

    if (isKeptOpen) {
      await showKept(host, 'manual')
    }

    if (isResume) {
      void openOnRestore(host).catch(() => undefined)
    }

    return result
  })

  function afterTool(
    engine: Host,
    e: Args<'tool.call'>,
    result: ResultOf['tool.call'] | undefined,
  ) {
    const isEdit = Tools.EDITING_TOOLS.some(name => name === e.tool)

    const hasEdited =
      isEdit &&
      result !== undefined &&
      result.deny === undefined &&
      result.isError !== true

    const hasLanded = isEdit ? hasEdited : Tools.mayHaveWritten(result)
    const call: unknown = hasEdited ? e : null
    const edited = isRecord(call) && (call.file_path ?? call.notebook_path)

    if (typeof edited === 'string') {
      noteEdits([edited])
    }

    if (hasLanded) {
      landed += 1
    }

    if (hasLanded && isPaneSeen()) {
      scheduleRefresh(engine)
    }

    const isMainLoopEdit = hasEdited && e.agentId === undefined

    /**
     * Only a main-loop edit, or a restored session, makes the first ask. After
     * an ask that did not open the pane, any edit or shell command that lands
     * asks again, since it may have given the diff something to list.
     */
    if (isMainLoopEdit || (hasLanded && isAutoOpenPending)) {
      void openOnFirstEdit(engine).catch(() => undefined)
    }
  }

  on(
    'tool.call',
    { tool: [...Tools.EDITING_TOOLS, ...Tools.SHELL_TOOLS] },
    async ($, e, next) => {
      let result: ResultOf['tool.call'] | undefined

      try {
        result = await next(e)

        return result
      } finally {
        if (host) {
          afterTool(host, e, result)
        }
      }
    },
  )

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined && isPaneSeen()) {
      backend?.expireHeadKey?.()
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (hasUntold) {
      rechecksDue = 2
    }

    const mayHoldThePersonsWords =
      e.isMeta !== true &&
      (e.origin.kind === 'plugin'
        ? e.origin.asUser === true
        : ['composer', 'bridge', 'sdk', 'unclassified'].includes(e.origin.kind))

    if (!mayHoldThePersonsWords) {
      return next(e)
    }

    await arming

    if (host && armed && carrying !== armed) {
      await recheckArmed(host)
    }

    const asked = armed

    if (!host || !asked || carrying === asked) {
      return next(e)
    }

    const context = e.context ?? []

    const text = Ask.fittedAskTextOf(
      asked.text,
      Limits.PROMPT_CONTEXT_MAX_CHARS -
        context.reduce((sum, entry) => sum + entry.length, 0),
    )

    if (text === undefined) {
      disarm(host)

      host.status(
        `${Views.sanitizeName(asked.path)}'s diff did not fit in the prompt ` +
          `and was dropped`,
      )

      redraw(host)

      return next(e)
    }

    carrying = asked

    try {
      const result = await next({ ...e, context: [...context, text] })

      if (result.drop === undefined) {
        Record.recorderOf(host).asked()

        if (armed === asked) {
          disarm(host)
          redraw(host)
        }
      }

      return result
    } finally {
      carrying = null
    }
  })
}
