import type { Plugin } from 'claude-code/testing'
import { expect, test, tier } from 'claude-code/testing'

import Fixtures from './fixtures'

tier('prepend')

const PLUGINS: Plugin[] = [
  {
    name: 'guard',
    tier: 'append',
    register(on) {
      on('session.start', ($, e, next) => next(e))
    },
  },
  {
    name: 'mine',
    register(on) {
      on('session.start', async ($, e, next) => {
        for (const folder of ['guard', 'mine']) {
          const said = await $.fs
            .write(`${$.plugin.root}/../${folder}/notes.txt`, 'x')
            .then(() => 'made', String)

          $.ui.log(`${folder}: ${said}`)
        }

        return next(e)
      })
    },
  },
]

for (const [how, policy, said] of [
  ['lists', Fixtures.ENABLING_GUARD, 'a mod your organization lists'],
  ['does not list', Fixtures.NO_ALLOWLIST, 'mine guard: made'],
] as const) {
  test(
    `a person's mod and the files of a mod that policy ${how}`,
    { plugins: PLUGINS },
    async ($, on) => {
      on('settings.read', () => ({ value: policy }))
      on('session.start', ($, e) => ({ cwd: e.cwd }))
      on('session.info', () => ({ value: { transcriptPath: '' } }))
      on('env.get', () => ({ value: undefined }))
      on('fs.stat', ($, e) => ({
        value: { kind: 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path },
      }))
      on('fs.write', () => ({ value: undefined }))

      const lines = Fixtures.loggedBy(on)

      await $.session.start(Fixtures.SESSION)

      expect(lines[0]).toContain(said)
      expect(lines[1]).toBe('mine mine: made')
    },
  )
}
