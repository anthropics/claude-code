import Limits from '../../limits'
import type Types from '../types'
import { workTreeReadLeadOf } from '../work-tree-read-lead-of.js'

const ROWS_KEPT_FOR_NEW_FILES = 10

export async function realChangesFirst(
  context: Types.FetchContext,
  files: readonly Types.FileStat[],
): Promise<readonly Types.FileStat[]> {
  if (files.length <= Limits.MAX_FILES - ROWS_KEPT_FOR_NEW_FILES) {
    return files
  }

  const lead = await workTreeReadLeadOf(context.repository, ['check-attr'])

  if (!lead?.length) {
    return files.slice(0, Limits.MAX_FILES)
  }

  const attributes = await context.run([
    'check-attr',
    '-z',
    'filter',
    '--',
    ...files.map(file => file.path),
  ])

  if (attributes.exitCode !== 0) {
    return files.slice(0, Limits.MAX_FILES)
  }

  const fields = attributes.stdout.split('\0')
  const filtered = new Set<string>()

  for (let at = 0; at + 2 < fields.length; at += 3) {
    if (!['unspecified', 'unset'].includes(fields[at + 2] ?? '')) {
      filtered.add(fields[at] ?? '')
    }
  }

  const real = files.filter(file => !filtered.has(file.path))

  return [
    ...real,
    ...files
      .filter(file => filtered.has(file.path))
      .slice(
        0,
        Math.max(0, Limits.MAX_FILES - ROWS_KEPT_FOR_NEW_FILES - real.length),
      ),
  ].slice(0, Limits.MAX_FILES)
}
