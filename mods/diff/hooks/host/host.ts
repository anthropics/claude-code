import type {
  CommandSpec,
  EngineInterface,
  FsEntry,
  FsStat,
  PaneCloseArgs,
  PaneOpenArgs,
  ProcessRunInit,
  ProcessRunResult,
  SessionMessage,
  TimerCall,
} from 'claude-code'

/**
 * The engine as `session.start` bound it from its `$`, each member spelled
 * `$.noun.event(...)` there; used by every later hook, timer and press.
 */
export type Host = {
  /**
   * `$.clock.now`.
   */
  now: () => Promise<number>

  /**
   * `$.clock.after`.
   */
  after: TimerCall

  /**
   * `$.clock.every`.
   */
  every: TimerCall

  /**
   * `$.process.run`.
   */
  run: (
    argv: readonly string[],
    init: ProcessRunInit,
  ) => Promise<ProcessRunResult>

  /**
   * `$.fs.stat`.
   */
  stat: (path: string) => Promise<FsStat>

  /**
   * `$.fs.stat` with `resolve`: also where the path lands.
   */
  resolve: (path: string) => Promise<Pick<FsStat, 'realPath'>>

  /**
   * `$.tool.check` of the tool reading the path.
   */
  checkRead: (
    tool: 'Read' | 'Grep' | 'Glob',
    path: string,
  ) => ReturnType<EngineInterface['tool']['check']>

  /**
   * The settings' permissions as text, to tell when they change.
   */
  rulesKey: () => Promise<string>

  /**
   * `$.session.cwd`.
   */
  cwd: () => Promise<string>

  root: () => Promise<string>

  addedFolders: () => Promise<readonly string[]>

  /**
   * The person's home folder (`$.env.get`), where the system tells it.
   */
  homeFolder: () => Promise<string | undefined>

  /**
   * `$.fs.list`: a directory's entries as they stand, links never followed.
   */
  listDir: (path: string) => Promise<FsEntry[]>

  /**
   * `$.fs.read`.
   */
  readFile: (path: string) => Promise<string>

  /**
   * `$.vcs.detect`; rejects where the session's files are on another machine.
   */
  detect: EngineInterface['vcs']['detect']

  /**
   * `$.vcs.diff`.
   */
  diff: EngineInterface['vcs']['diff']

  /**
   * Reads the plugin's store (`$.store.get`).
   */
  storeGet: (key: string) => Promise<unknown>

  /**
   * Writes the plugin's store (`$.store.set`).
   */
  storeSet: (key: string, value: unknown) => Promise<void>

  /**
   * Whether the session checkpoints edits (`$.settings.read`, `$.env.get`):
   * the built-in panel opens on an edit only while it does.
   */
  isCheckpointing: () => Promise<boolean>

  /**
   * Whether a background session, always fullscreen, has `tui` at `default`.
   * Renderer variables don't count: they are the background service's.
   */
  isMainScreenChosen: () => Promise<boolean>

  /**
   * `$.session.messages`.
   */
  messages: () => Promise<SessionMessage[]>

  /**
   * `$.ui.invalidate("ui.render")`: every pane instance draws again.
   */
  invalidate: () => void

  focus: (key: string) => Promise<unknown>

  /**
   * `$.ui.status`: the plugin's line under the prompt.
   */
  status: (text: string | undefined) => void

  /**
   * One debug line under the plugin's name (`$.ui.log`).
   */
  uiLog: (text: string) => void

  /**
   * `$.ui.open`.
   */
  openPane: (pane: PaneOpenArgs) => Promise<unknown>

  /**
   * `$.ui.close`.
   */
  closePane: (pane: PaneCloseArgs) => Promise<void>

  /**
   * `$.command.register`; rejects while another `/diff` is listed.
   */
  registerCommand: (spec: CommandSpec) => Promise<unknown>

  /**
   * Which session the pane-shown row is latched to, as `$.session.id` says.
   */
  sessionId: () => Promise<string>

  /**
   * When the session began, `$.session.usage`'s `startedAt`: where the line
   * between this session's edits and earlier ones falls, a resumed session's
   * first start, moved by `/clear`. Not a number under an engine that
   * predates it, where the plugin's own start stands in.
   */
  startedAt: () => Promise<unknown>

  /**
   * `$.telemetry.mark`; rejects where the telemetry built-in is absent.
   */
  mark: EngineInterface['telemetry']['mark']

  /**
   * `$.telemetry.log`; rejects where the telemetry built-in is absent.
   */
  log: EngineInterface['telemetry']['log']
}
