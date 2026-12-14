import type { Repository } from '../repository'

export type WorkTreeReadLead = (
  repository: Repository,
) => Promise<readonly string[] | null>
