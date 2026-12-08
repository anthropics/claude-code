import type {
  EventResult,
  NextOrigin,
  TurnStepResult,
  TurnStepTextChunk,
} from 'claude-code'

const WORK = new Set([
  'prompt.submit',
  'command.run',
  'session.compact',
  'session.send',
  'tool.call',
  'tool.check',
  'tool.judge',
  'tool.run',
  'agent.spawn',
  'agent.call',
])
const READS = new Set([
  'state.get',
  'settings.read',
  'session.info',
  'ui.invalidate',
])
const NOTICES = new RegExp(
  '^(classic|clock|skill|attribution|plugin|engine)\\.' +
    '|^(tool|command|config)\\.describe$|^(tool|agent|ui)\\.offer$|^agent\\.report$' +
    '|^prompt\\.(?!(submit|mention|read|paint)$)|^vcs\\.(detect|list)$' +
    '|^session\\.(start|end|receive|attach|detach|measure|stop|state)$' +
    '|^turn\\.(start|step|complete)$' +
    '|^ui\\.(render|resolve|press|input|select|message|fault|pointer|key|tip)$',
)
const SHOWN = /^(ui|state|turn)\./
const OPENING = 'This session is stopped: A mod your organization requires'
const NAME_CHARS = 64

export type Stop = {
  text?: string
  waiting: Set<(text: string) => void>
}

type Shaped =
  | 'prompt.submit'
  | 'command.run'
  | 'session.compact'
  | 'session.send'
  | 'tool.check'
  | 'tool.call'
  | 'vcs.status'
  | 'vcs.release'

type Raise = { readonly event: string; readonly origin: NextOrigin }

export function stopText(name: unknown): string {
  const plain = String(name).replace(/[^\p{L}\p{N}._-]+/gu, ' ').trim()
  const named = plain && ` ("${plain.slice(0, NAME_CHARS)}")`

  return (
    `${OPENING}${named} isn't running. ` +
    'You can start a new session, or leave this one idle for about 10 minutes and send your message again. ' +
    "If it's still stopped, ask your admin to fix or remove the mod."
  )
}

export function hearRows(stop: Stop, value: unknown): void {
  const failed = [value ?? []]
    .flat()
    .map((row): Record<string, unknown> => Object(row))
    .find(row => row.scope === 'managed' && row.state === 'failed')
  const text = failed && stopText(failed.name)
  stop.text = text

  if (text !== undefined) {
    stop.waiting.forEach(wake => wake(text))
  }
}

export function isRefusable(
  stop: Stop,
  { event, origin }: Raise,
  own: string,
): boolean {
  const { plugin, tier } = origin

  if (tier === 'prepend' && plugin === own) {
    return false
  }

  if (tier === 'core' || tier === 'builtin') {
    return WORK.has(event) || (tier === 'core' && event === 'http.fetch')
  }

  return tier === 'prepend' || tier === 'append'
    ? WORK.has(event)
    : !READS.has(event) && !NOTICES.test(event)
}

export function isShown(stop: Stop, { event }: Raise, e: unknown): boolean {
  return (
    stop.text !== undefined &&
    (event === 'session.append'
      ? JSON.stringify(e).includes(OPENING)
      : SHOWN.test(event))
  )
}

export function refusalAt(event: string, text: string): EventResult<Shaped> {
  switch (event) {
    case 'prompt.submit':
      return { drop: text }
    case 'command.run':
      return { text }
    case 'session.compact':
    case 'session.load':
      return { skip: text }
    case 'session.send':
      return { isDelivered: false, reason: text }
    case 'tool.check':
    case 'tool.judge':
      return { decision: 'deny', reason: text }
    case 'vcs.diff':
    case 'vcs.status':
      return { unknown: text }
    case 'vcs.release':
      return { kept: text }
    default:
      return { deny: text }
  }
}

export async function* toldInPlace(
  e: { readonly turnId: string; readonly index: number },
  text: string,
): AsyncGenerator<TurnStepTextChunk, TurnStepResult> {
  yield { kind: 'text', index: 0, text }

  return {
    turnId: e.turnId,
    index: e.index,
    answer: text,
    toolUses: [],
    stopReason: null,
    usage: null,
  }
}

export async function untilStopped<T, R>(
  stop: Stop,
  go: () => Promise<T>,
  refuse: (text: string) => R,
): Promise<T | R> {
  if (stop.text !== undefined) {
    return refuse(stop.text)
  }

  let wake = (_text: string): void => {}
  const stopped = new Promise<string>(resolve => {
    wake = resolve
  })
  stop.waiting.add(wake)

  try {
    return await Promise.race([go(), stopped.then(refuse)])
  } finally {
    stop.waiting.delete(wake)
  }
}
