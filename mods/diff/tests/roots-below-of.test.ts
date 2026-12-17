import { expect, test, tier } from 'claude-code/testing'

import { rootsBelowOf } from '../hooks/roots-below-of'

tier('builtin')

const ENTRY = { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } as const

test('a folder that does not answer costs itself alone', async () => {
  const roots = await rootsBelowOf(
    {
      stat: path =>
        path === '/apis/dead/.git'
          ? new Promise(() => undefined)
          : path === '/apis/mail/.git'
            ? Promise.resolve(ENTRY)
            : Promise.reject(new Error('ENOENT')),
      listDir: () =>
        Promise.resolve(
          ['dead', 'docs', 'mail'].map(name => ({ ...ENTRY, name })),
        ),
      homeFolder: () => Promise.resolve('/home/me'),
      after: (_ms, run) => {
        void (async () => {
          for (let turn = 0; turn < 99; turn += 1) {
            await null
          }

          run()
        })()

        return { cancel: () => undefined }
      },
    },
    '/apis',
    ['/apis-old/mail', '/apis/mail/send'],
  )

  expect(roots).toEqual(['/apis/mail', '/apis/mail'])
})

test('on Windows one repository has one name', async () => {
  const roots = await rootsBelowOf(
    {
      stat: path =>
        path === 'C:\\apis\\mail/.git'
          ? Promise.resolve(ENTRY)
          : Promise.reject(new Error('ENOENT')),
      listDir: () => Promise.resolve([{ ...ENTRY, name: 'mail' }]),
      homeFolder: () => Promise.resolve('C:\\Users\\me'),
      after: () => ({ cancel: () => undefined }),
    },
    'C:\\apis',
    ['C:\\apis\\mail\\send', 'C:/apis/mail/send'],
  )

  expect([...new Set(roots)]).toEqual(['C:\\apis\\mail'])
  expect(roots).toHaveLength(3)
})
