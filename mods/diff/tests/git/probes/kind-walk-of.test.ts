import { describe, expect, test, tier } from 'claude-code/testing'

import Git from '../../../hooks/git'
import Fixtures from '../../fixtures'

tier('builtin')

describe('kind-walk-of', () => {
  const DEEP_PATH = Array.from({ length: Fixtures.WALK_DEPTH }, () => 'a').join(
    '/',
  )

  function walkOf(budget: number) {
    const listed: string[] = []

    const walk = Git.kindWalkOf(
      directory => {
        listed.push(directory)

        return Promise.resolve(Fixtures.listingOf([['a', 'dir']]))
      },
      '/repo',
      budget,
    )

    return { walk, listed }
  }

  test('a fifty-thousand-deep path reads over-budget in budget', async () => {
    const { walk, listed } = walkOf(Fixtures.WALK_BUDGET)

    expect(await walk.entryOf(DEEP_PATH)).toBe('over-budget')
    expect(listed.length).toBe(Fixtures.WALK_BUDGET)
  })

  test('a path within the budget reads its entry from its parent', async () => {
    const { walk, listed } = walkOf(Fixtures.WALK_BUDGET)

    expect(await walk.entryOf('a/a/a')).toEqual({ kind: 'dir', mtimeMs: 0 })
    expect(await walk.entryOf('a/a/b')).toBe(null)
    expect(listed).toEqual(['/repo', '/repo/a', '/repo/a/a'])
  })

  test('a composed name finds the entry listed decomposed', async () => {
    const walk = Git.kindWalkOf(
      () => Promise.resolve(Fixtures.listingOf([['e\u0301', 'dir']])),
      '/repo',
      Fixtures.WALK_BUDGET,
    )

    expect(await walk.entryOf('\u00e9/\u00e9')).toEqual({
      kind: 'dir',
      mtimeMs: 0,
    })
  })
})
