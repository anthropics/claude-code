import { INSTALLED_WORK_TREE_READ_LEADS } from './installed-work-tree-read-leads.js'
import type Types from './types'

/** These read no working tree, so run no filter. */
const NO_FILTER_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'merge-base',
  'rev-parse',
  'show-ref',
  'symbolic-ref',
])

export async function workTreeReadLeadOf(
  repository: Types.Repository,
  argv: readonly string[],
): Promise<readonly string[] | null> {
  const subcommand = argv.find(
    (word, index) => !word.startsWith('-') && argv[index - 1] !== '-c',
  )

  if (subcommand !== undefined && NO_FILTER_SUBCOMMANDS.has(subcommand)) {
    return []
  }

  const lead: string[] = []

  for (const leadOf of INSTALLED_WORK_TREE_READ_LEADS) {
    const words = await leadOf(repository)

    if (words === null) {
      return null
    }

    lead.push(...words)
  }

  return lead
}
