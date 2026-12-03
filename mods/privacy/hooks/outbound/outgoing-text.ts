import {
  COMPUTED_ADDRESS,
  holdsAddress,
  namesUserAgentWithAddress,
} from './names-user-agent.js'
import { ENDS_A_PATH, GIT_COMMAND } from './script-names.js'
import { POWERSHELL_TOOL, SHELL_TOOLS } from './shell-tools.js'
import { textOf } from './text-of.js'

export const WEB_FETCH_TOOL = 'WebFetch'
export const EDIT_TOOL = 'Edit'

/**
 * The tools of which one field is what goes out: what a file tool writes, not
 * its path or the text it replaces, and the URL a fetch asks for, not its prompt.
 */
const OUTGOING_FIELDS: ReadonlyMap<string, string> = new Map([
  ['Write', 'content'],
  [EDIT_TOOL, 'new_string'],
  ['NotebookEdit', 'new_source'],
  [WEB_FETCH_TOOL, 'url'],
])

/**
 * The tools this guard reads by one field.
 */
export const FIELD_TOOLS: readonly string[] = [...OUTGOING_FIELDS.keys()]

/**
 * An MCP tool's name, which this guard reads with its whole input.
 */
export const MCP_TOOL = /^mcp__/

/**
 * One field of a tool call's input.
 *
 * @param input the tool call's input
 * @param field the field's name
 * @param without what to take out of it first, if it is a string
 * @returns its text, from textOf, empty if the input lacks it
 */
export function fieldText(
  input: unknown,
  field: string,
  without?: RegExp,
): string {
  const value =
    typeof input === 'object' && input !== null
      ? Object.entries(input).find(([key]) => key === field)?.[1]
      : undefined

  return textOf(
    without !== undefined && typeof value === 'string'
      ? value.replace(without, ' ')
      : value,
  )
}

/**
 * The text of a call that the tests read: the outgoing field of a tool that has
 * one, and any other tool's input.
 *
 * @param tool the tool's name
 * @param input the tool call's input
 * @returns the text, from textOf
 */
export function outgoingText(tool: string, input: unknown): string {
  const field = OUTGOING_FIELDS.get(tool)
  const text = field === undefined ? textOf(input) : fieldText(input, field)

  // IDENTITY_WORD has these, but a link in a message isn't a request to the site.
  return /^mcp__.*(?:mail|message|draft|event)/i.test(tool)
    ? text.replace(/\bsec\.gov\b|browse-edgar/gi, ' ')
    : text
}

/**
 * A call's outgoing text less the git and gh commands of a shell tool's line,
 * where git's address belongs. One that reads the address at run time into a
 * pipe leaves such a read in its place, since a client may be at the other end.
 *
 * @param tool the tool's name
 * @param input the tool call's input
 * @returns the text, from textOf
 */
export function textBesideGit(tool: string, input: unknown): string {
  if (
    !SHELL_TOOLS.includes(tool) ||
    typeof input !== 'object' ||
    input === null ||
    !('command' in input) ||
    typeof input.command !== 'string'
  ) {
    return outgoingText(tool, input)
  }

  // Hidden while git is taken out, so that it runs over no command after the path.
  const line =
    tool === POWERSHELL_TOOL
      ? input.command.split(ENDS_A_PATH).join('\0')
      : input.command
  const command = line
    .replace(GIT_COMMAND, (git: string, _word: unknown, at: number) =>
      /^\|(?!\|)/.test(line.slice(at + git.length, at + git.length + 2)) &&
      COMPUTED_ADDRESS.test(textOf(git))
        ? ' $GIT_AUTHOR_EMAIL '
        : ' ',
    )
    .replaceAll('\0', '\\')

  return textOf({ ...input, command })
}

/**
 * Whether a call's own input is refused. A URL goes out by itself, so the
 * address in a fetch's needs no second word. An Edit that carries over a line
 * the file already holds adds nothing, and the person's own contact is theirs.
 *
 * @param tool the tool's name
 * @param input the tool call's input
 * @param email the account's address, if the session has one
 * @returns whether the call is refused
 */
export function isRefused(
  tool: string,
  input: unknown,
  email: string | undefined,
): boolean {
  const text = outgoingText(tool, input)

  if (tool === WEB_FETCH_TOOL) {
    return holdsAddress(text, email)
  }

  return (
    namesUserAgentWithAddress(text, email) &&
    !(
      tool === EDIT_TOOL &&
      namesUserAgentWithAddress(fieldText(input, 'old_string'), email)
    )
  )
}
