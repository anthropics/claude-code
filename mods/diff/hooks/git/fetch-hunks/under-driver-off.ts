import type Types from '../types'
import { workTreeReadLeadOf } from '../work-tree-read-lead-of.js'

export async function underDriverOff(
  run: Types.GitRun,
  repository: Types.Repository,
  paths: readonly string[],
): Promise<ReadonlySet<string> | null> {
  const lead = await workTreeReadLeadOf(repository, ['check-attr'])

  if (lead === null) {
    return null
  }

  if (lead.length === 0) {
    return new Set()
  }

  const { exitCode, stdout } = await run([
    'check-attr',
    '-z',
    'filter',
    '--',
    ...paths,
  ])

  if (exitCode !== 0) {
    return null
  }

  const fields = stdout.split('\0')
  const off = new Set<string>()

  for (let at = 0; at + 2 < fields.length; at += 3) {
    if (lead.includes(`filter.${fields[at + 2]}.clean=`)) {
      off.add(fields[at] ?? '')
    }
  }

  return off
}
