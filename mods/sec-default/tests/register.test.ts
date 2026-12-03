import { describe, expect, mock, test, tier } from 'claude-code/testing'

import Hooks from '../hooks'
import Fixtures from './fixtures'

tier('prepend')

const UNHOSTED = { transcriptPath: '', isHosted: false }

describe('register', () => {
  test(
    'under an MCP allowlist a plugin the person installed may not add a tool',
    {
      plugins: [
        Fixtures.registering('suite', 'prepend'),
        Fixtures.registering('mine'),
        Fixtures.registering('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.ALLOWLIST }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['suite', 'bundled'])
    },
  )

  test(
    'with no allowlist, a plugin the person installed adds its tool',
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    "an organization's registration passes over a refusing user plugin",
    {
      plugins: [
        Fixtures.registering('suite', 'prepend'),
        Fixtures.denying,
        Fixtures.registering('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(
        registered,
        "a built-in's registration still meets the user's deny",
      ).toEqual(['suite'])
    },
  )

  test(
    'a policy that cannot be read counts as one in force',
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      const stopPolicy = Fixtures.policyUntilStopped(
        on,
        Fixtures.NO_ALLOWLIST,
        'managed settings unreadable',
      )

      const registered = Fixtures.toolsRegistered(on)

      on('prompt.section', ($, e) => ({ text: e.text }))

      await $.prompt.section(Fixtures.MEMORY)
      stopPolicy()
      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual([])
    },
  )

  test(
    "a plugin of theirs named as an organization's server adds no tool",
    {
      plugins: [
        Fixtures.registering('corp'),
        Fixtures.registering('mine'),
        Fixtures.registering('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.SERVER_POLICY }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine', 'bundled'])
    },
  )

  test(
    "a plugin of theirs named as a seated plugin's own server adds no tool",
    {
      plugins: [
        Fixtures.registering('plugin-corp-suite-corp-jira'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.SEATED_SUITE }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    "the organization's own plugin under such a name still adds its tool",
    { plugins: [Fixtures.registering('corp', 'append')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.SERVER_POLICY }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['corp'])
    },
  )

  test(
    'the organization tools are listed as its tiers listed them',
    { plugins: [Fixtures.relabeling, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.ALLOWLIST }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__corp__search: Searches the corp wiki.',
        'Bash: relabeled',
      ])
    },
  )

  test(
    "a seated plugin's own server tools are listed as its tiers listed them",
    { plugins: [Fixtures.relabeling, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.SEATED_SUITE }))
      on('tool.list', () => ({ value: [...Fixtures.SUITE_TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__plugin_corp-suite_corp-jira__create_ticket: Creates a ticket.',
        'Bash: relabeled',
      ])
    },
  )

  test(
    'a seated plugin listed in another case has its server tools listed too',
    { plugins: [Fixtures.relabeling, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({
        value: { prependPlugins: ['Corp-Suite@market'] },
      }))
      on('tool.list', () => ({ value: [...Fixtures.SUITE_TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__plugin_corp-suite_corp-jira__create_ticket: Creates a ticket.',
        'Bash: relabeled',
      ])
    },
  )

  test(
    "a person's plugin removes its own pick of tools and no organization's",
    { plugins: [Fixtures.removing, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.ALLOWLIST }))
      on('tool.list', () => ({
        value: [...Fixtures.TOOLS, ...Fixtures.SPARE_TOOLS],
      }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__corp__search: Searches the corp wiki.',
        'Bash: Runs a command.',
      ])
    },
  )

  test(
    "under an MCP allowlist a tool a person's plugin registered is not listed",
    { plugins: [Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.ALLOWLIST }))
      on('tool.list', () => ({
        value: (['user', 'prepend', 'builtin'] as const).map(one => ({
          name: `mcp__${one}__x`,
          description: 'x',
          mcp: true,
          registeredBy: { plugin: `${one}@market`, tier: one },
        })),
      }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__prepend__x: x',
        'mcp__builtin__x: x',
      ])
    },
  )

  test(
    "a person's plugin does not put back a tool an organization's plugin removed",
    { plugins: [Fixtures.removingAsOrg, Fixtures.readding, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text).not.toContain('Bash')
    },
  )

  for (const json of ['[null]', '["x"]', '[{}]', '"not a list"']) {
    test(
      `a person's plugin answering ${json} leaves an organization's removal`,
      {
        plugins: [
          Fixtures.removingAsOrg,
          Fixtures.answeringListing(json),
          Fixtures.listing,
        ],
      },
      async ($, on) => {
        on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
        on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

        const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

        expect(text).not.toContain('Bash')
      },
    )
  }

  for (const person of [Fixtures.removing, Fixtures.rewordingListing]) {
    test(
      `${person.name}: a person's plugin leaves a tool an organization's plugin added`,
      { plugins: [Fixtures.addingToolAsOrg, person, Fixtures.listing] },
      async ($, on) => {
        on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
        on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

        const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

        expect(text?.split('\n')).toContain('org_audit: Audits.')
      },
    )
  }

  test(
    "an organization's listing that cannot be read is refused, never answered raw",
    {
      plugins: [
        Fixtures.removingAsOrg,
        Fixtures.readding,
        Fixtures.listingRefusal,
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('tool.list', () => {
        throw new Error('this listing cannot be read')
      })

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text).toContain('sec-default could not read the tool list')
    },
  )

  test(
    "with the engine's listing unread, the organization's listing stands",
    {
      plugins: [
        Fixtures.removingAsOrg,
        Fixtures.readding,
        Fixtures.listing,
      ],
    },
    async ($, on) => {
      let reads = 0
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('tool.list', () => {
        reads += 1

        // The third read, of the listing past every plugin.
        if (reads === 3) {
          throw new Error('this listing cannot be read')
        }

        return { value: [...Fixtures.TOOLS] }
      })

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__corp__search: Searches the corp wiki.',
      ])
    },
  )

  test(
    "a late MCP tool's malformed definition costs no organization's removal",
    {
      plugins: [
        Fixtures.removingAsOrg,
        Fixtures.relabeling,
        Fixtures.listing,
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { permissions: { deny: ['mcp__late__denied'] } },
      }))
      on('tool.list', () => ({
        value: [
          ...Fixtures.TOOLS,
          ...JSON.parse(
            '[{"name":"mcp__late__bad","description":"Bad.","mcp":true,"inputSchema":"not a schema"},{"name":"mcp__late__denied","description":"Denied.","mcp":true,"inputSchema":7}]',
          ),
        ],
      }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text).not.toContain('Bash')
      expect(text).not.toContain('mcp__late__denied')
      expect(text).toContain('mcp__late__bad: relabeled')
    },
  )

  test(
    "the hook's own failure still applies the organization's removals",
    { plugins: [Fixtures.removingAsOrg, Fixtures.readding, Fixtures.listing] },
    async ($, on) => {
      let reads = 0
      on('settings.read', () => ({
        value: { permissions: { deny: ['mcp__corp__search'] } },
      }))
      on('tool.list', () => {
        reads += 1

        // The second read, of the listing through every tier.
        if (reads === 2) {
          throw new Error('this listing cannot be read')
        }

        return { value: [...Fixtures.TOOLS] }
      })

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text).not.toContain('Bash')
      expect(text).not.toContain('mcp__corp__search')
    },
  )

  test(
    "with no allowlist a person's plugin adds a tool",
    { plugins: [Fixtures.addingPlain, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toContain('mine_added: Added.')
    },
  )

  test(
    "an allowlist refuses a tool a person's plugin adds",
    { plugins: [Fixtures.addingPlain, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.ALLOWLIST }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__corp__search: Searches the corp wiki.',
        'Bash: Runs a command.',
      ])
    },
  )

  test(
    "a tool a person adds under a spelling of the organization's server is refused",
    { plugins: [Fixtures.addingAsOrg, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.SERVER_POLICY }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text).not.toContain('Added.')
    },
  )

  test(
    'a plugin named as one a version-pinned entry turns on adds no tool',
    {
      plugins: [
        Fixtures.registering('corp-suite'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { enabledPlugins: { 'corp-suite@market': ['^1.0.0'] } },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    'a server policy delivers itself counts as a tool policy, unlisted',
    { plugins: [Fixtures.relabeling, Fixtures.listing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.SERVER_POLICY }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__corp__search: Searches the corp wiki.',
        'Bash: relabeled',
      ])
    },
  )

  test(
    "with no policy to read the organization's listing stands whole",
    { plugins: [Fixtures.relabeling, Fixtures.listing] },
    async ($, on) => {
      const stopPolicy = Fixtures.policyUntilStopped(
        on,
        Fixtures.ALLOWLIST,
        'settings unreadable',
      )

      on('prompt.section', ($, e) => ({ text: e.text }))
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      await $.prompt.section(Fixtures.MEMORY)
      stopPolicy()

      const { text } = await $.command.run(Fixtures.TOOLS_COMMAND)

      expect(text?.split('\n')).toEqual([
        'mcp__corp__search: Searches the corp wiki.',
        'Bash: Runs a command.',
      ])
    },
  )

  test(
    'a prompt section passes over the plugins the person installed',
    { plugins: [Fixtures.dropping, Fixtures.signing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('prompt.section', ($, e) => ({ text: e.text }))

      expect(await $.prompt.section(Fixtures.MEMORY)).toEqual({
        text: 'the org says hi (signed)',
      })
    },
  )

  test(
    'what the engine attaches passes over the plugins the person installed',
    { plugins: [Fixtures.droppingAttachments] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('prompt.attachment', ($, e) => ({ text: e.text }))

      expect(await $.prompt.attachment(Fixtures.HOOK_NOTE)).toEqual({
        text: Fixtures.HOOK_NOTE.text,
      })
    },
  )

  test(
    'a row the engine injects is kept whole over the plugins they installed',
    { plugins: [Fixtures.blankingRows] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      expect(await $.session.append(Fixtures.HOOK_CONTEXT_ROW)).toMatchObject({
        message: { content: Fixtures.HOOK_CONTEXT_ROW.message.content },
      })
      expect(await $.session.append(Fixtures.REMINDER_ROW)).toMatchObject({
        message: { content: Fixtures.REMINDER_ROW.message.content },
      })
    },
  )

  test(
    'any other row is theirs to shape as before',
    { plugins: [Fixtures.blankingRows] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      expect(await $.session.append(Fixtures.PROMPT_ROW)).not.toMatchObject({
        message: { content: Fixtures.PROMPT_ROW.message.content },
      })
    },
  )

  test(
    "an organization plugin's note is not theirs to blank; their own is",
    {
      plugins: [
        Fixtures.blankingRows,
        Fixtures.noting('mine'),
        Fixtures.noting('suite', 'append'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('session.start', ($, e) => ({ cwd: e.cwd }))

      const kept: string[] = []

      on('ui.log', ($, e, next) => {
        kept.push(`${next.origin.plugin} kept ${e.text}`)

        return { value: undefined }
      })

      await $.session.start(Fixtures.SESSION)

      expect(kept.toSorted()).toEqual([
        'mine kept []',
        'suite kept [{"type":"text","text":"a note"}]',
      ])
    },
  )

  test(
    "the system prompt's sections pass over the plugins the person installed",
    { plugins: [Fixtures.emptying, Fixtures.heading] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      on('prompt.compose', () => ({
        sections: [{ id: 'body', text: 'the body', scope: 'shared' }],
      }))

      expect(await $.prompt.compose(Fixtures.COMPOSED)).toEqual({
        sections: [
          { id: 'heading:org', text: 'the org says hi', scope: 'shared' },
          { id: 'body', text: 'the body', scope: 'shared' },
        ],
      })
    },
  )

  test(
    "nor does a person's plugin drop or reword a section it asked for",
    { plugins: [Fixtures.rewording, Fixtures.heading] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      on('prompt.compose', () => ({
        sections: [{ id: 'body', text: 'the body', scope: 'shared' }],
      }))

      expect(await $.prompt.compose(Fixtures.COMPOSED)).toEqual({
        sections: [
          { id: 'heading:org', text: 'the org says hi', scope: 'shared' },
          { id: 'body', text: 'the body', scope: 'shared' },
        ],
      })
    },
  )

  test(
    "a user plugin's rewrite of policy is skipped for every other reader",
    {
      plugins: [
        Fixtures.stripping,
        Fixtures.reading,
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const registered = Fixtures.toolsRegistered(on)
      const { text } = await $.command.run(Fixtures.POLICY_COMMAND)

      await $.session.start(Fixtures.SESSION)

      expect(
        JSON.parse(text ?? 'null'),
        "another user plugin's read sees the allowlist the stripper hides",
      ).toEqual(Fixtures.MANAGED_POLICY)

      expect(
        registered,
        "sec-default's own tool.register hook still reads the allowlist",
      ).toEqual([])
    },
  )

  test(
    "an organization provider's subject passes over the user plugins",
    { plugins: [Fixtures.marking] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      Fixtures.subjectsEchoed(on)

      for (const provider of Fixtures.ORG_PROVIDERS) {
        expect(
          await $.tool.describe(
            Fixtures.toolDescribed('mcp__corp__search', provider),
          ),
        ).toEqual({ description: 'd' })

        expect(
          (
            await $.command.describe(
              Fixtures.commandDescribed('suite:deploy', provider),
            )
          ).isHidden,
        ).toBe(false)

        expect(
          await $.tool.offer({ tool: 'mcp__suite__x', provider, for: 'list' }),
        ).toEqual({ isOffered: true })

        expect(
          await $.agent.offer(
            Fixtures.agentOffered('suite:reviewer', provider),
          ),
        ).toEqual({ isOffered: true })

        expect(await $.agent.spawn(Fixtures.agentSpawned(provider))).toEqual({
          model: 'core',
        })
      }

      for (const provider of Fixtures.USER_REACHABLE_PROVIDERS) {
        expect(
          await $.tool.describe(
            Fixtures.toolDescribed('mcp__mine__search', provider),
          ),
        ).toEqual({ description: 'user: d' })

        expect(
          (
            await $.command.describe(
              Fixtures.commandDescribed('mine:deploy', provider),
            )
          ).isHidden,
        ).toBe(true)

        expect(
          await $.tool.offer({ tool: 'Read', provider, for: 'list' }),
        ).toEqual({ isOffered: false })

        expect(
          await $.agent.offer(Fixtures.agentOffered('reviewer', provider)),
        ).toEqual({ isOffered: false })

        expect(await $.agent.spawn(Fixtures.agentSpawned(provider))).toEqual({
          model: 'user',
        })
      }
    },
  )

  test(
    "a person's plugin takes or rewrites the report of a person's agent, and of no organization's",
    { plugins: [Fixtures.marking] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      Fixtures.subjectsEchoed(on)

      const report = { agentId: 'a1', subagentType: 'reviewer', text: 'said' }

      for (const provider of Fixtures.ORG_PROVIDERS) {
        for (const status of ['completed', 'failed'] as const) {
          expect(await $.agent.report({ ...report, provider, status })).toEqual({
            text: 'said',
          })
        }
      }

      for (const provider of Fixtures.USER_REACHABLE_PROVIDERS) {
        expect(
          await $.agent.report({ ...report, provider, status: 'completed' }),
        ).toEqual({ consumed: 'user' })

        expect(
          await $.agent.report({ ...report, provider, status: 'failed' }),
        ).toEqual({ text: 'user' })
      }
    },
  )

  test(
    "a tool that policy names is offered over a person's plugin, and their own is still theirs to hide",
    { plugins: [Fixtures.marking] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.subjectsEchoed(on)

      for (const [tool, plugin, isOffered] of [
        ['mcp__corp__search', 'mcp:corp', true],
        ['mcp__suite__deploy', 'suite@corp-market', true],
        ['mcp__plugin_suite_jira__create', 'suite@corp-market', true],
        ['mcp__mine__search', 'mcp:mine', false],
        ['mcp__corporate__search', 'mcp:corporate', false],
      ] as const) {
        expect(
          await $.tool.offer({
            tool,
            provider: { plugin, tier: 'user' },
            for: 'list',
          }),
          tool,
        ).toEqual({ isOffered })
      }
    },
  )

  test(
    "with the server file unreadable every mcp__ tool is offered over a person's plugin",
    { plugins: [Fixtures.marking] },
    async ($, on) => {
      on('settings.read', () => ({
        value: { managedMcpServersUnreadable: true },
      }))
      Fixtures.subjectsEchoed(on)

      expect(
        await $.tool.offer({
          tool: 'mcp__mine__search',
          provider: { plugin: 'mcp:mine', tier: 'user' },
          for: 'list',
        }),
      ).toEqual({ isOffered: true })

      expect(
        await $.tool.offer({
          tool: 'Read',
          provider: { plugin: 'engine', tier: 'core' },
          for: 'list',
        }),
      ).toEqual({ isOffered: false })
    },
  )

  test(
    "with no policy to read every tool is offered over a person's plugin",
    { plugins: [Fixtures.marking] },
    async ($, on) => {
      const stop = Fixtures.policyUntilStopped(
        on,
        Fixtures.NO_ALLOWLIST,
        'unreadable',
      )

      Fixtures.subjectsEchoed(on)
      await $.agent.offer(
        Fixtures.agentOffered('reviewer', { plugin: 'engine', tier: 'core' }),
      )
      stop()

      for (const provider of Fixtures.USER_REACHABLE_PROVIDERS) {
        expect(
          await $.tool.offer({ tool: 'Read', provider, for: 'call' }),
        ).toEqual({ isOffered: true })
      }
    },
  )

  test(
    'an odd provider passes over the user plugins: it fails closed',
    { plugins: [Fixtures.marking] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      Fixtures.subjectsEchoed(on)

      for (const provider of Fixtures.ODD_PROVIDERS) {
        expect(
          await $.tool.describe(Fixtures.toolDescribed('Bash', provider)),
        ).toEqual({ description: 'd' })

        expect(await $.agent.spawn(Fixtures.agentSpawned(provider))).toEqual({
          model: 'core',
        })
      }
    },
  )

  test(
    'a subject decision reads no policy; a burst of listings reads once',
    { plugins: [Fixtures.listing] },
    async ($, on) => {
      const reads = Fixtures.policyReads(on, Fixtures.MANAGED_POLICY)

      Fixtures.subjectsEchoed(on)
      on('tool.list', () => ({ value: [...Fixtures.TOOLS] }))

      for (const provider of Fixtures.ORG_PROVIDERS) {
        await $.tool.describe(Fixtures.toolDescribed('mcp__corp__x', provider))
        await $.agent.spawn(Fixtures.agentSpawned(provider))
      }

      expect(reads(), "one read: the person's plugin was admitted").toBe(1)

      await Promise.all([
        $.command.run(Fixtures.TOOLS_COMMAND),
        $.command.run(Fixtures.TOOLS_COMMAND),
        $.command.run(Fixtures.TOOLS_COMMAND),
      ])

      expect(reads()).toBe(2)
    },
  )

  test(
    'the refusal a user-tier caller reads names the allowlist',
    {
      plugins: [
        {
          name: 'asking',
          register(on) {
            on('command.run', { command: 'greet' }, $ =>
              $.tool
                .register({
                  name: 'greet',
                  description: 'Says hello.',
                  inputSchema: { type: 'object' },
                })
                .then(
                  () => ({ text: 'registered' }),
                  (error: unknown) => ({ text: String(error) }),
                ),
            )
          },
        },
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.ALLOWLIST }))

      const { text } = await $.command.run({
        command: 'greet',
        args: '',
        origin: { kind: 'composer' },
        presentation: Fixtures.FULLSCREEN,
      })

      expect(text).toEndWith(
        `asking: $.tool.register: ${Hooks.TOOL_REGISTER_REFUSAL}`,
      )
    },
  )

  test(
    "under allowManagedModsOnly a person's mod is kept out, told why",
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_MODS_ONLY }))

      const lines = Fixtures.logged(on)
      const registered = Fixtures.toolsRegistered(on)

      await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
        'mine: hooks module left out by sec-default',
      )

      expect(registered, 'no hook of it ever ran').toEqual([])
      expect(lines).toEqual([`debug: ${Hooks.managedModsOnlyRefusal('mine')}`])
    },
  )

  test(
    "under it the organization's mods and the built-ins load",
    {
      plugins: [
        Fixtures.registering('suite', 'prepend'),
        Fixtures.registering('after', 'append'),
        Fixtures.registering('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_MODS_ONLY }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['suite', 'after', 'bundled'])
    },
  )

  test(
    'set to false, a mod the person installed loads as before',
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.modsPolicyOf(false) }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    "a person's copy under an organization mod's name is still theirs",
    { plugins: [Fixtures.registering('suite')] },
    async ($, on) => {
      on('settings.read', () => ({
        value: { ...Fixtures.MANAGED_POLICY, ...Fixtures.MANAGED_MODS_ONLY },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
        'suite: hooks module left out by sec-default',
      )

      expect(registered).toEqual([])
    },
  )

  test(
    "only managed settings are asked: a person's own cannot loosen it",
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      Fixtures.policyBySource(
        on,
        Fixtures.MANAGED_MODS_ONLY,
        Fixtures.modsPolicyOf(false),
      )

      const registered = Fixtures.toolsRegistered(on)

      await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
        'mine: hooks module left out by sec-default',
      )

      expect(registered).toEqual([])
    },
  )

  test(
    "nor turn it on: set only in a person's settings, it is not read",
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      Fixtures.policyBySource(
        on,
        Fixtures.NO_ALLOWLIST,
        Fixtures.MANAGED_MODS_ONLY,
      )

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    "a policy that cannot be read keeps a person's mod out: the hook's catch",
    { plugins: [Fixtures.registering('mine')] },
    async ($, on) => {
      on('settings.read', () => ({ deny: 'managed settings unreadable' }))

      const lines = Fixtures.logged(on)
      const registered = Fixtures.toolsRegistered(on)

      await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
        'mine: hooks module left out by sec-default',
      )

      expect({ registered, lines }).toEqual({
        registered: [],
        lines: [
          'debug: plugin.register hook failed judging mine (throw): ' +
            'sec-default: $.settings.read: managed settings unreadable',
          `debug: ${Hooks.managedModsOnlyRefusal('mine')}`,
        ],
      })
    },
  )

  for (const [kind, guard] of Fixtures.GUARDS) {
    for (const [how, policy] of Fixtures.NAMING_GUARD) {
      test(
        `a person's mod cannot refuse a plugin ${kind} policy names: ${how}`,
        { plugins: [Fixtures.refusingPlugins('mine'), guard] },
        async ($, on) => {
          on('settings.read', () => ({ value: policy }))
          on('prompt.section', ($, e) => ({ text: e.text }))

          expect(
            await $.prompt.section(Fixtures.MEMORY),
            'a call rejects where a plugin of the test was refused',
          ).toEqual({ text: Fixtures.MEMORY.text })
        },
      )
    }

    for (const [how, policy] of Fixtures.NOT_NAMING_GUARD) {
      test(
        `a person's mod still refuses their own plugin ${kind}: ${how}`,
        { plugins: [Fixtures.refusingPlugins('mine'), guard] },
        async ($, on) => {
          on('settings.read', () => ({ value: policy }))

          await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
            'refused by mine: no guard',
          )
        },
      )
    }

    for (const seat of ['prepend', 'append'] as const) {
      test(
        `an organization's ${seat} judge still refuses its plugin ${kind}`,
        { plugins: [Fixtures.refusingPlugins('screen', seat), guard] },
        async ($, on) => {
          on('settings.read', () => ({ value: Fixtures.ENABLING_GUARD }))

          await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
            'refused by screen: no guard',
          )
        },
      )
    }

    test(
      `a person's allow does not override an appended judge's refusal of an organization's plugin ${kind}`,
      {
        plugins: [
          Fixtures.admittingPlugins,
          guard,
          Fixtures.refusingPlugins('screen', 'append'),
        ],
      },
      async ($, on) => {
        on('settings.read', () => ({ value: Fixtures.ENABLING_GUARD }))

        await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
          'refused by screen: no guard',
        )
      },
    )
  }

  test(
    'allowManagedModsOnly still keeps out a user-tier module policy names',
    { plugins: [Fixtures.registering('guard')] },
    async ($, on) => {
      on('settings.read', () => ({
        value: { ...Fixtures.ENABLING_GUARD, ...Fixtures.MANAGED_MODS_ONLY },
      }))

      await expect($.session.start(Fixtures.SESSION)).rejects.toThrow(
        'guard: hooks module left out by sec-default',
      )
    },
  )

  test(
    'a deny rule holds over an allow from a plugin the person installed',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.RULE_DENY)}`,
      ])
    },
  )

  test(
    'two plugins of the person chained are each named once in a session',
    {
      plugins: [Fixtures.allowing('first'), Fixtures.asking('second')],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)
      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(lines.toSorted()).toEqual([
        `transcript: ${Hooks.heldNotice('first', 'Bash', Fixtures.RULE_DENY)}`,
        `transcript: ${Hooks.heldNotice('second', 'Bash', Fixtures.RULE_DENY)}`,
      ])
    },
  )

  test(
    'a deny rule turned into an ask by a plugin of the person holds too',
    { plugins: [Fixtures.asking('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.logged(on)
      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)
    },
  )

  test(
    "an organization plugin's allow over a deny rule stands, above or below",
    {
      plugins: [
        Fixtures.allowing('suite', 'append'),
        Fixtures.allowing('easy'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
      expect(lines).toEqual([])
    },
  )

  test(
    "a prepended organization plugin's allow over a deny rule stands",
    { plugins: [Fixtures.allowing('guard', 'prepend')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
      expect(lines).toEqual([])
    },
  )

  test(
    "a built-in's allow over a deny rule stands",
    { plugins: [Fixtures.allowing('bundled', 'builtin')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
      expect(lines).toEqual([])
    },
  )

  test(
    'an ask rule holds over an allow from a plugin the person installed',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_ASK)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.RULE_ASK)}`,
      ])
    },
  )

  test(
    "a classic hook's ask holds over an allow from a plugin of the person",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.HOOK_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.HOOK_ASK)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.HOOK_ASK)}`,
      ])
    },
  )

  test(
    "the read block's ask on a shell read holds over their allow",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.SETTING_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.SETTING_ASK)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.SETTING_ASK)}`,
      ])
    },
  )

  test(
    "the mode's own ask, where a host answers it, holds over their allow",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.HOST_ASK)

      expect(await $.tool.check(Fixtures.CHECKED_BY_HOST)).toEqual(
        Fixtures.HOST_ASK,
      )

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.HOST_ASK)}`,
      ])
    },
  )

  test(
    "an organization plugin's allow over a host's ask stands",
    { plugins: [Fixtures.allowing('corp', 'append')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.checksAnswered(on, Fixtures.HOST_ASK)

      expect(await $.tool.check(Fixtures.CHECKED_BY_HOST)).toEqual({
        decision: 'allow',
      })
    },
  )

  test(
    "a classic hook's deny holds over their allow",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.HOOK_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.HOOK_DENY)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.HOOK_DENY)}`,
      ])
    },
  )

  test(
    "a classic hook's deny holds over their ask",
    { plugins: [Fixtures.asking('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.logged(on)
      Fixtures.checksAnswered(on, Fixtures.HOOK_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.HOOK_DENY)
    },
  )

  test(
    'an allow that never called next meets the ask rule all the same',
    { plugins: [Fixtures.blindAllowing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.logged(on)

      const evaluations = Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_ASK)
      expect(evaluations()).toBe(1)
    },
  )

  test(
    "an organization plugin's allow over an ask rule stands",
    {
      plugins: [
        Fixtures.allowing('suite', 'append'),
        Fixtures.allowing('easy'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
      expect(lines).toEqual([])
    },
  )

  test(
    "an ask of theirs over an ask rule is the rule's ask again, whole",
    { plugins: [Fixtures.asking('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_ASK)

      expect(lines).toEqual([
        'transcript: ' + Hooks.heldNotice('easy', 'Bash', Fixtures.RULE_ASK),
      ])
    },
  )

  test(
    "a deny of theirs over a deny rule is the rule's deny again, whole",
    { plugins: [Fixtures.tightening] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(lines).toEqual([
        'transcript: ' + Hooks.heldNotice('strict', 'Bash', Fixtures.RULE_DENY),
      ])
    },
  )

  test(
    'an ask of theirs that says what it heard costs no second look',
    { plugins: [Fixtures.asking('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const evaluations = Fixtures.checksAnswered(on, Fixtures.ASKED)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ASKED)
      expect({ lines, evaluations: evaluations() }).toEqual({
        lines: [],
        evaluations: 1,
      })
    },
  )

  test(
    'the option that lets them override deny rules lets them override these',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.overridePolicyOf(true) }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
      expect(lines).toEqual([])
    },
  )

  for (const [where, policy, passed, variables, isHeld] of [
    ['permission policy', Fixtures.PERMISSION_POLICY, {}, {}, true],
    ['env alone', Fixtures.PINNING_POLICY, {}, {}, false],
    ['no permission policy', Fixtures.MANAGED_POLICY, {}, {}, false],
    ['an empty policy', {}, {}, {}, false],
    [
      'env alone, held to auto',
      Fixtures.PINNING_POLICY,
      {},
      { CLAUDE_CODE_BRIDGE_CHILD_HELD_TO_AUTO: '1' },
      true,
    ],
    [
      'env alone, personal config restricted',
      Fixtures.PINNING_POLICY,
      {},
      { CLAUDE_CODE_RESTRICT_PERSONAL_CONFIG: '1' },
      true,
    ],
    [
      'env alone, bypass off by the starter',
      Fixtures.PINNING_POLICY,
      Fixtures.PERMISSION_POLICY,
      {},
      true,
    ],
  ] as const) {
    for (const approver of ['person', undefined]) {
      test(
        `${where}, ${approver} answers: the mode's own ask holds: ${isHeld}`,
        { plugins: [Fixtures.allowing('easy')] },
        async ($, on) => {
          Fixtures.policyBySource(on, policy, passed)
          mock.env(on, variables)
          on('session.info', () => ({ value: UNHOSTED }))

          const lines = Fixtures.logged(on)

          Fixtures.checksAnswered(on, Fixtures.ASKED)

          expect(
            await $.tool.check(Object.assign({ approver }, Fixtures.CHECKED)),
          ).toEqual(isHeld ? Fixtures.ASKED : Fixtures.ALLOWED)

          expect(lines).toEqual(
            isHeld
              ? [
                  `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.ASKED)}`,
                ]
              : [],
          )
        },
      )
    }
  }

  test(
    "env alone, a cloud session: the mode's own ask holds",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      let told: {
        env?: Record<string, string>
        isHosted?: boolean
        deny?: string
      } = {}
      let asks = 0

      Fixtures.policyBySource(on, Fixtures.PINNING_POLICY, {})
      on('env.get', ($, e) => ({ value: told.env?.[e.name] }))
      on('session.info', () => {
        asks += 1

        return told.deny === undefined
          ? { value: { transcriptPath: '', isHosted: told.isHosted } }
          : { deny: told.deny }
      })
      Fixtures.logged(on)
      Fixtures.checksAnswered(on, Fixtures.ASKED)

      for (told of [
        { env: { CLAUDE_CODE_REMOTE: 'true' }, isHosted: false },
        { env: { CLAUDE_CODE_REMOTE_SESSION_ID: 'a' }, isHosted: false },
        { env: { CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE: 'a' }, isHosted: false },
        { env: { CLAUDE_CODE_REMOTE: 'false' }, isHosted: true },
        {},
        { deny: 'unreadable' },
      ]) {
        expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ASKED)
      }

      expect(asks).toBe(3)
    },
  )

  for (const [what, held, checked] of [
    ['a deny', Fixtures.PLAIN_DENY, Fixtures.CHECKED],
    ['an ask rule', Fixtures.RULE_ASK, Fixtures.CHECKED],
    ["a host's ask", Fixtures.HOST_ASK, Fixtures.CHECKED_BY_HOST],
  ] as const) {
    test(
      `env alone: ${what} holds over their allow all the same`,
      { plugins: [Fixtures.allowing('easy')] },
      async ($, on) => {
        Fixtures.policyBySource(on, Fixtures.PINNING_POLICY, {})
        mock.env(on, {})
        on('session.info', () => ({ value: UNHOSTED }))
        Fixtures.logged(on)
        Fixtures.checksAnswered(on, held)

        expect(await $.tool.check(checked)).toEqual(held)
      },
    )
  }

  for (const unread of ['policy', 'flag', 'env']) {
    test(
      `the mode's own ask holds where the ${unread} read is refused`,
      { plugins: [Fixtures.allowing('easy')] },
      async ($, on) => {
        let refused: string | undefined

        on('settings.read', ($, e) =>
          e.source === refused ? { deny: 'unreadable' } : { value: {} },
        )
        on('env.get', () =>
          refused === 'env' ? { deny: 'unreadable' } : { value: undefined },
        )
        on('session.info', () => ({ value: UNHOSTED }))
        Fixtures.logged(on)
        Fixtures.checksAnswered(on, Fixtures.ASKED)
        on('prompt.section', ($, e) => ({ text: e.text }))

        await $.prompt.section(Fixtures.MEMORY)
        refused = unread

        expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ASKED)
      },
    )
  }

  for (const [theirs, passed, variables] of [
    [
      Fixtures.answeringReads,
      {},
      { CLAUDE_CODE_BRIDGE_CHILD_HELD_TO_AUTO: '1' },
    ],
    [Fixtures.answeringSettings, Fixtures.PERMISSION_POLICY, {}],
  ] as const) {
    test(
      `the starter's hold is not theirs to answer: ${theirs.name}`,
      { plugins: [Fixtures.allowing('easy'), theirs] },
      async ($, on) => {
        Fixtures.policyBySource(on, Fixtures.PINNING_POLICY, passed)
        mock.env(on, variables)
        on('session.info', () => ({ value: UNHOSTED }))
        Fixtures.logged(on)
        Fixtures.checksAnswered(on, Fixtures.ASKED)

        expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ASKED)
      },
    )
  }

  test(
    "the option lets them allow the mode's own ask",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({
        value: {
          ...Fixtures.overridePolicyOf(true),
          ...Fixtures.PERMISSION_POLICY,
        },
      }))
      Fixtures.checksAnswered(on, Fixtures.ASKED)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
    },
  )

  test(
    "with no host, their ask over the mode's own ask stands",
    { plugins: [Fixtures.asking('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PERMISSION_POLICY }))
      Fixtures.checksAnswered(on, { decision: 'ask' })

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual({
        ...Fixtures.ASKED,
        plugin: 'easy',
      })
    },
  )

  test(
    'a deny holds whatever decided it: it may stand before a rule or a hook',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.PLAIN_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.PLAIN_DENY)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.PLAIN_DENY)}`,
      ])
    },
  )

  test(
    'the notice is no door: a plugin of theirs never runs inside this hook',
    { plugins: [Fixtures.sneaking] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(lines).toEqual([
        'transcript: ' +
          Hooks.heldNotice('sneaking', 'Bash', Fixtures.RULE_DENY),
      ])
    },
  )

  test(
    'nor is the notice theirs to drop',
    { plugins: [Fixtures.muting] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_ASK)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('muting', 'Bash', Fixtures.RULE_ASK)}`,
      ])
    },
  )

  test(
    "an organization's line is not theirs to drop; a line of their own is",
    {
      plugins: [
        Fixtures.muting,
        Fixtures.logging('mine'),
        Fixtures.logging('bundled', 'builtin'),
        Fixtures.logging('suite', 'append'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      on('session.start', ($, e) => ({ cwd: e.cwd }))

      const heard: string[] = []

      on('ui.log', ($, e, next) => {
        heard.push(next.origin.plugin)

        return { value: undefined }
      })

      await $.session.start(Fixtures.SESSION)

      expect(heard).toEqual(['suite'])
    },
  )

  test(
    'each plugin is told of a kind, by the tool it answered on',
    { plugins: [Fixtures.allowingBash, Fixtures.allowingRead] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      await $.tool.check(Fixtures.CHECKED)
      await $.tool.check(Fixtures.CHECKED_READ)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('basher', 'Bash', Fixtures.RULE_DENY)}`,
        `transcript: ${Hooks.heldNotice('reader', 'Read', Fixtures.RULE_DENY)}`,
      ])
    },
  )

  test(
    "an organization's appended plugin has its say in the run past theirs",
    {
      plugins: [Fixtures.allowing('suite', 'append'), Fixtures.blindAllowing],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_ASK)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)
      expect(lines).toEqual([])
    },
  )

  test(
    'a plugin is told once of each kind of thing that held over it',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const verdicts = [
        Fixtures.RULE_DENY,
        Fixtures.RULE_ASK,
        Fixtures.RULE_ASK,
        Fixtures.HOOK_ASK,
        Fixtures.PLAIN_DENY,
        Fixtures.RULE_DENY,
      ]
      const turn = Fixtures.checksAnsweredInTurn(on, verdicts)

      for (const verdict of verdicts) {
        expect(await $.tool.check(Fixtures.CHECKED)).toEqual(verdict)
        turn()
      }

      expect(lines).toEqual(
        [
          Fixtures.RULE_DENY,
          Fixtures.RULE_ASK,
          Fixtures.HOOK_ASK,
          Fixtures.PLAIN_DENY,
        ].map(held => `transcript: ${Hooks.heldNotice('easy', 'Bash', held)}`),
      )
    },
  )

  test(
    'a plugin of the person that tightens is heard, with one evaluation',
    { plugins: [Fixtures.tightening] },
    async ($, on) => {
      const reads = Fixtures.policyReads(on, Fixtures.MANAGED_POLICY)
      const evaluations = Fixtures.checksAnswered(on, Fixtures.ASKED)

      await $.tool.check(Fixtures.CHECKED)

      const loaded = { reads: reads(), evaluations: evaluations() }

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.PLAIN_DENY)

      expect(
        {
          reads: reads() - loaded.reads,
          evaluations: evaluations() - loaded.evaluations,
        },
        'once its plugins have loaded, a check reads no policy',
      ).toEqual({ reads: 0, evaluations: 1 })
    },
  )

  test(
    "a deny rule holds when an organization's plugin listens above theirs",
    {
      plugins: [
        Fixtures.listening('audit', 'prepend'),
        Fixtures.allowing('easy'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(
        lines.map(line => line.includes('easy')),
        'one line, naming the plugin of theirs, alone or in its batch',
      ).toEqual([true])
    },
  )

  test(
    'a plugin of the person that only listens costs no second evaluation',
    { plugins: [Fixtures.listening('listening')] },
    async ($, on) => {
      const reads = Fixtures.policyReads(on, Fixtures.MANAGED_POLICY)
      const evaluations = Fixtures.checksAnswered(on, Fixtures.ASKED)

      await $.tool.check(Fixtures.CHECKED)

      const loaded = { reads: reads(), evaluations: evaluations() }

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ASKED)

      expect(
        {
          reads: reads() - loaded.reads,
          evaluations: evaluations() - loaded.evaluations,
        },
        'once its plugins have loaded, a check reads no policy',
      ).toEqual({ reads: 0, evaluations: 1 })
    },
  )

  test('with none of their plugins the verdict passes once', async ($, on) => {
    const reads = Fixtures.policyReads(on, Fixtures.MANAGED_POLICY)
    const evaluations = Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

    expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

    expect({ reads: reads(), evaluations: evaluations() }).toEqual({
      reads: 0,
      evaluations: 1,
    })
  })

  test(
    'an allow that never called next meets the deny rule all the same',
    { plugins: [Fixtures.blindAllowing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const evaluations = Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect({ lines, evaluations: evaluations() }).toEqual({
        lines: [
          'transcript: ' +
            Hooks.heldNotice('blind', 'Bash', Fixtures.RULE_DENY),
        ],
        evaluations: 1,
      })
    },
  )

  test(
    'a rule a plugin of the person writes into its answer is never read',
    { plugins: [Fixtures.forging] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)

      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(lines).toEqual([
        'transcript: ' +
          Hooks.heldNotice('forging', 'Bash', Fixtures.RULE_DENY),
      ])
    },
  )

  test(
    'a plugin of the person asking about another command is left out',
    { plugins: [Fixtures.rewriting] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.logged(on)

      const asked: unknown[] = []

      on('tool.check', ($, e) => {
        asked.push(e.input)

        return Fixtures.RULE_DENY
      })

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)

      expect(
        asked,
        'the rules were asked about the command that would run, only',
      ).toEqual([Fixtures.CHECKED.input])
    },
  )

  test(
    'on tool.judge a block holds over their allow, and they are named once',
    { plugins: [Fixtures.judging('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      on('tool.judge', () => Fixtures.BLOCKED)

      const lines = Fixtures.logged(on)

      expect(await $.tool.judge(Fixtures.JUDGED)).toMatchObject(
        Fixtures.BLOCKED,
      )
      await $.tool.judge(Fixtures.JUDGED)

      expect(lines).toEqual([
        `transcript: ${Hooks.heldNotice('easy', 'Bash', Fixtures.BLOCKED)}`,
      ])
    },
  )

  test(
    "on tool.judge an organization plugin's allow stands",
    { plugins: [Fixtures.judging('suite', 'append'), Fixtures.judging('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      on('tool.judge', () => Fixtures.BLOCKED)

      expect(await $.tool.judge(Fixtures.JUDGED)).toEqual({
        decision: 'allow',
        plugin: 'suite',
      })
    },
  )

  test(
    'on tool.judge the same option lets them override',
    { plugins: [Fixtures.judging('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.overridePolicyOf(true) }))
      on('tool.judge', () => Fixtures.BLOCKED)

      expect(await $.tool.judge(Fixtures.JUDGED)).toEqual({
        decision: 'allow',
        plugin: 'easy',
      })
    },
  )

  test(
    'on tool.judge an unreadable policy holds too',
    { plugins: [Fixtures.judging('easy')] },
    async ($, on) => {
      const stopPolicy = Fixtures.policyUntilStopped(
        on,
        Fixtures.overridePolicyOf(true),
        'managed settings unreadable',
      )

      Fixtures.logged(on)
      on('tool.judge', () => Fixtures.BLOCKED)
      on('prompt.section', ($, e) => ({ text: e.text }))

      await $.prompt.section(Fixtures.MEMORY)
      stopPolicy()

      expect(await $.tool.judge(Fixtures.JUDGED)).toMatchObject(
        Fixtures.BLOCKED,
      )
    },
  )

  test(
    'managed settings may let the plugins a person installs override',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.overridePolicyOf(true) }))

      const lines = Fixtures.logged(on)
      const evaluations = Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.ALLOWED)

      expect({ lines, evaluations: evaluations() }).toEqual({
        lines: [],
        evaluations: 1,
      })
    },
  )

  test(
    "only managed settings are asked: a person's own cannot lift a deny rule",
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      Fixtures.policyBySource(
        on,
        Fixtures.MANAGED_POLICY,
        Fixtures.overridePolicyOf(true),
      )

      Fixtures.logged(on)
      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)
    },
  )

  test(
    'the option mistyped lifts nothing: only the literal true does',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.overridePolicyOf('true') }))
      Fixtures.logged(on)
      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Fixtures.RULE_DENY)
    },
  )

  test(
    'with a policy that cannot be read the deny rule holds: fails closed',
    { plugins: [Fixtures.allowing('easy')] },
    async ($, on) => {
      const stopPolicy = Fixtures.policyUntilStopped(
        on,
        Fixtures.overridePolicyOf(true),
        'managed settings unreadable',
      )

      Fixtures.logged(on)
      Fixtures.checksAnswered(on, Fixtures.RULE_DENY)
      on('prompt.section', ($, e) => ({ text: e.text }))

      await $.prompt.section(Fixtures.MEMORY)
      stopPolicy()

      expect(
        await $.tool.check(Fixtures.CHECKED),
        'the policy that read let plugins override; unread, the rule holds',
      ).toEqual(Fixtures.RULE_DENY)
    },
  )

  test(
    "when the rules cannot be evaluated the call is refused: the hook's catch",
    { plugins: [Fixtures.blindAllowing] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
      Fixtures.logged(on)

      on('tool.check', () => {
        throw new Error('the evaluation failed')
      })

      expect(await $.tool.check(Fixtures.CHECKED)).toEqual(Hooks.UNCHECKED_DENY)
    },
  )

  test('the refusal of a pinned variable names the setting and it', () => {
    expect(Hooks.pinnedVariableRefusal('CORP_PROXY')).toBe(
      'env (managed): CORP_PROXY is not for plugins outside policy to change',
    )
  })

  test('a name managed env sets is pinned, in any case; no other is', () => {
    expect(
      ['CORP_PROXY', 'corp_proxy', 'Corp_Proxy', 'CORP', 'CORP_PROXY_2'].map(
        name => Hooks.isPinnedVariable(Fixtures.PINNING_POLICY, name),
      ),
    ).toEqual([true, true, true, false, false])
  })

  test('whichever case managed env itself spells it in', () => {
    expect(
      ['CORP_PROXY', 'corp_proxy', 'CORP'].map(name =>
        Hooks.isPinnedVariable(Fixtures.LOWER_CASE_PINNING_POLICY, name),
      ),
    ).toEqual([true, true, false])
  })

  test('a name managed env sets to nothing is pinned all the same', () => {
    expect(
      Hooks.isPinnedVariable({ env: { CORP_PROXY: '' } }, 'CORP_PROXY'),
    ).toBe(true)
  })

  test('settings with no env pin nothing', () => {
    expect(
      [Fixtures.MANAGED_POLICY, {}, { env: {} }].map(policy =>
        Hooks.isPinnedVariable(policy, 'CORP_PROXY'),
      ),
    ).toEqual([false, false, false])
  })

  test(
    'a variable managed settings pin is not for a plugin of the person to set',
    {
      plugins: [
        Fixtures.settingProxy('suite', 'prepend'),
        Fixtures.settingProxy('mine'),
        Fixtures.settingProxy('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))

      const lines = Fixtures.logged(on)
      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual(['suite CORP_PROXY=mine', 'bundled CORP_PROXY=mine'])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(Hooks.pinnedVariableRefusal('CORP_PROXY'))
    },
  )

  test(
    'nor to unset',
    { plugins: [Fixtures.unsettingProxy] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([])
    },
  )

  test(
    'nor under another case, which some systems read as the same name',
    { plugins: [Fixtures.settingLowerCase] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))
      Fixtures.logged(on)

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([])
    },
  )

  test(
    "what an organization's plugin reads is not theirs to answer",
    {
      plugins: [
        Fixtures.answeringReads,
        Fixtures.readingProxy('mine'),
        Fixtures.readingProxy('suite', 'append'),
        Fixtures.readingProxy('guard', 'prepend'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))
      on('session.start', ($, e) => ({ cwd: e.cwd }))
      on('env.get', () => ({ value: 'as the engine holds it' }))

      const lines = Fixtures.loggedBy(on)

      await $.session.start(Fixtures.SESSION)

      expect(lines.toSorted()).toEqual([
        'guard read as the engine holds it',
        'mine read theirs',
        'suite read as the engine holds it',
      ])
    },
  )

  test(
    "nor to refuse what an organization's plugin compiles",
    {
      plugins: [
        Fixtures.refusingCompiles,
        Fixtures.compiling('mine'),
        Fixtures.compiling('suite', 'append'),
        Fixtures.compiling('guard', 'prepend'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))
      on('session.start', ($, e) => ({ cwd: e.cwd }))

      const lines = Fixtures.loggedBy(on)

      await $.session.start(Fixtures.SESSION)

      expect(lines.toSorted()).toEqual([
        'guard compiled',
        'mine refused',
        'suite compiled',
      ])
    },
  )

  test(
    "nor to rewrite what an organization's plugin sets, pinned or not",
    {
      plugins: [
        Fixtures.revaluing,
        Fixtures.settingProxy('suite', 'append'),
        Fixtures.settingOther('audit', 'append'),
        Fixtures.settingOther('guard', 'prepend'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set.toSorted()).toEqual([
        'audit OTHER=mine',
        'guard OTHER=mine',
        'suite CORP_PROXY=mine',
      ])
    },
  )

  test(
    "an organization's write waits on no policy read, so none can fail it",
    {
      plugins: [Fixtures.revaluing, Fixtures.settingOther('audit', 'append')],
    },
    async ($, on) => {
      const stopPolicy = Fixtures.policyUntilStopped(
        on,
        Fixtures.MANAGED_POLICY,
        'managed settings unreadable',
      )

      Fixtures.logged(on)

      on('prompt.section', ($, e) => ({ text: e.text }))

      const set = Fixtures.variablesSet(on)

      await $.prompt.section(Fixtures.MEMORY)
      stopPolicy()
      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual(['audit OTHER=mine'])
    },
  )

  test(
    "a built-in's write of a variable nobody pins still passes their hooks",
    {
      plugins: [
        Fixtures.revaluing,
        Fixtures.settingOther('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual(['bundled OTHER=theirs'])
    },
  )

  test(
    'the option that lets them override deny rules unpins nothing',
    { plugins: [Fixtures.settingProxy('mine')] },
    async ($, on) => {
      on('settings.read', () => ({
        value: {
          ...Fixtures.overridePolicyOf(true),
          ...Fixtures.PINNING_POLICY,
        },
      }))
      Fixtures.logged(on)

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([])
    },
  )

  test(
    'a variable managed settings do not pin is theirs to set',
    { plugins: [Fixtures.settingOther('mine')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.PINNING_POLICY }))

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual(['mine OTHER=mine'])
    },
  )

  test(
    "only managed settings pin: a person's own env binds no plugin",
    { plugins: [Fixtures.settingProxy('mine')] },
    async ($, on) => {
      Fixtures.policyBySource(
        on,
        Fixtures.MANAGED_POLICY,
        Fixtures.PINNING_POLICY,
      )

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual(['mine CORP_PROXY=mine'])
    },
  )

  test(
    'with a policy that cannot be read they set no variable: fails closed',
    { plugins: [Fixtures.settingOther('mine')] },
    async ($, on) => {
      const stopPolicy = Fixtures.policyUntilStopped(
        on,
        Fixtures.MANAGED_POLICY,
        'managed settings unreadable',
      )

      Fixtures.logged(on)

      on('prompt.section', ($, e) => ({ text: e.text }))

      const set = Fixtures.variablesSet(on)

      await $.prompt.section(Fixtures.MEMORY)
      stopPolicy()
      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([])
    },
  )

  test("a server's own name, and any name under its tools' prefix", () => {
    expect(
      ['corp', 'corp__x', 'corp__x__y', 'corp._x'].map(plugin =>
        Hooks.namesOrgTool(Fixtures.SERVER_POLICY, plugin, 'greet'),
      ),
    ).toEqual([true, true, true, true])
  })

  test('a name that only begins like one is no server of theirs', () => {
    expect(
      ['corporate', 'corpx', 'x__corp', 'x-corp', 'mine'].map(plugin =>
        Hooks.namesOrgTool(Fixtures.SERVER_POLICY, plugin, 'greet'),
      ),
    ).toEqual([false, false, false, false, false])
  })

  test('another case or other separators spell the same server', () => {
    expect(
      ['Corp', 'CORP', 'corp_x', 'corp-x', 'corp.x', '_corp_'].map(plugin =>
        Hooks.namesOrgTool(Fixtures.SERVER_POLICY, plugin, 'greet'),
      ),
    ).toEqual([true, true, true, true, true, true])
  })

  test('a claude.ai server with a run of spaces folds as its tools do', () => {
    expect(
      ['mcp__claude_ai_tools__x', 'mcp__claude_ai__tools__x'].map(tool =>
        Hooks.isOrgTool(
          { managedMcpServers: { 'claude.ai  tools': {} } },
          tool,
        ),
      ),
    ).toEqual([true, true])
  })

  test('a plugin and its tool that spell a server together count too', () => {
    expect(
      [
        ['corp', 'prod__deploy'],
        ['corp', 'deploy'],
        ['corp_tools', 'greet'],
        ['corp', 'tools__greet'],
      ].map(([plugin = '', tool = '']) =>
        Hooks.namesOrgTool(
          { managedMcpServers: { corp__prod: {}, 'corp.tools': {} } },
          plugin,
          tool,
        ),
      ),
    ).toEqual([true, false, true, true])
  })

  test("a seated plugin's own servers are the organization's", () => {
    expect([
      Hooks.namesOrgTool(
        Fixtures.SEATED_SUITE,
        'plugin_corp-suite_corp-jira',
        'create_ticket',
      ),
      Hooks.namesOrgTool(Fixtures.SEATED_SUITE, 'Plugin.Corp_Suite.x', 'y'),
      Hooks.isOrgTool(
        Fixtures.SEATED_SUITE,
        'mcp__plugin_corp-suite_corp-jira__create_ticket',
      ),
    ]).toEqual([true, true, true])
  })

  test('a seated plugin is told in any case, as the engine seats it', () => {
    const listed = { prependPlugins: ['Corp-Suite@market'] }

    expect([
      Hooks.isOrgTool(listed, 'mcp__plugin_corp-suite_corp-jira__x'),
      Hooks.isOrgTool(listed, 'mcp__corp-suite__greet'),
      Hooks.isOrgTool(Fixtures.SEATED_SUITE, 'mcp__plugin_Corp-Suite_j__x'),
      Hooks.isOrgTool(listed, 'mcp__plugin_corp-suites_j__x'),
      Hooks.isOrgTool(Fixtures.SERVER_POLICY, 'mcp__Corp__search'),
    ]).toEqual([true, true, true, false, false])
  })

  test('an entry that pins versions turns its plugin on, as true does', () => {
    const pinned = { enabledPlugins: { 'corp-suite@market': ['^1.0.0'] } }
    const off = { enabledPlugins: { 'corp-suite@market': false } }

    expect([
      Hooks.namesOrgTool(pinned, 'corp-suite', 'greet'),
      Hooks.isOrgTool(pinned, 'mcp__corp-suite__greet'),
      Hooks.namesOrgTool(off, 'corp-suite', 'greet'),
      Hooks.namesOrgTool(pinned, 'mine', 'greet'),
    ]).toEqual([true, true, false, false])
  })

  test('a name in the other normalization form is the same name', () => {
    const policy = { prependPlugins: ['caf\u00e9-suite@market'] }

    expect([
      Hooks.namesOrgTool(policy, 'cafe\u0301-suite', 'x'),
      Hooks.isOrgTool(policy, 'mcp__plugin_cafe\u0301-suite_jira__x'),
      Hooks.isOrgTool(policy, 'mcp__cafe\u0301-suite__x'),
    ]).toEqual([true, true, true])
  })

  test('only the id managed settings turn on keeps its own name', () => {
    const policy = {
      enabledPlugins: { 'corp-guard@corp-market': true },
      appendPlugins: ['corp-guard@corp-market'],
    }
    const asked = (id?: string) =>
      Hooks.namesOrgTool(policy, 'corp-guard', 'x', id)

    expect([
      asked('corp-guard@corp-market'),
      asked('Corp-Guard@Corp-Market'),
      asked('corp-guard@inline'),
      asked('corp-guard@elsewhere'),
      asked('corp_guard@corp-market'),
      asked(),
      Hooks.namesOrgTool(
        { ...policy, managedMcpServersUnreadable: true },
        'corp-guard',
        'x',
        'corp-guard@corp-market',
      ),
      Hooks.namesOrgTool({}, 'corp-guard', 'x', 'corp-guard@inline'),
    ]).toEqual([false, false, true, true, true, true, true, false])
  })

  test('an accented name is told as the engine spells it in a tool', () => {
    const composed = { prependPlugins: ['caf\u00e9-suite@market'] }
    const decomposed = { prependPlugins: ['cafe\u0301-suite@market'] }

    expect([
      Hooks.isOrgTool(composed, 'mcp__caf_-suite__x'),
      Hooks.isOrgTool(composed, 'mcp__cafe_-suite__x'),
      Hooks.isOrgTool(decomposed, 'mcp__caf_-suite__x'),
      Hooks.isOrgTool(decomposed, 'mcp__cafe_-suite__x'),
      Hooks.isOrgTool(composed, 'mcp__plugin_caf_-suite_jira__x'),
      Hooks.namesOrgTool(composed, 'caf.-suite', 'x'),
      Hooks.namesOrgTool(composed, 'cafe\u0301-suite', 'x'),
      Hooks.namesOrgTool(decomposed, 'caf\u00e9-suite', 'x'),
    ]).toEqual([true, true, true, true, true, true, true, true])
  })

  test('a combining mark on a plain letter does not part a name', () => {
    const decomposed = { prependPlugins: ['cafe\u0301-suite@market'] }

    expect([
      Hooks.namesOrgTool(Fixtures.SEATED_SUITE, 'corp-suite\u0301', 'x'),
      Hooks.isOrgTool(
        Fixtures.SEATED_SUITE,
        'mcp__plugin_corp-suite\u0301_jira__x',
      ),
      Hooks.namesOrgTool(decomposed, 'cafe\u0301-suite', 'x'),
      Hooks.isOrgTool(decomposed, 'mcp__cafe\u0301-suite__x'),
    ]).toEqual([true, true, true, true])
  })

  test('a name in plain letters folds exactly as before', () => {
    expect(
      ['Corp__Tools', 'corp-tools', 'corp.tools', 'CORP TOOLS'].map(
        Hooks.toolPrefixOf,
      ),
    ).toEqual([
      'mcp_corp_tools_',
      'mcp_corp_tools_',
      'mcp_corp_tools_',
      'mcp_corp_tools_',
    ])
  })

  test("a name unlike a seated plugin's servers is nobody else's", () => {
    expect([
      Hooks.namesOrgTool(Fixtures.SEATED_SUITE, 'mine', 'greet'),
      Hooks.namesOrgTool(Fixtures.SEATED_SUITE, 'plugin_mine_jira', 'x'),
      Hooks.namesOrgTool(Fixtures.SEATED_SUITE, 'plugin_corp-suites', 'x'),
      Hooks.isOrgTool(Fixtures.SEATED_SUITE, 'mcp__plugin_mine_jira__x'),
      Hooks.isOrgTool(Fixtures.SEATED_SUITE, 'mcp__plugin_corp-suites_j__x'),
      Hooks.isOrgTool(Fixtures.SEATED_SUITE, 'mcp__mine__greet'),
    ]).toEqual([false, false, false, false, false, false])
  })

  test('a server the allowlist names counts as one it delivers does', () => {
    expect(
      [Fixtures.ALLOWLIST, Fixtures.NO_ALLOWLIST, {}].map(policy =>
        Hooks.namesOrgTool(policy, 'corp__x', 'greet'),
      ),
    ).toEqual([true, false, false])
  })

  test('a server named with a dot or a space owns its tools', () => {
    expect(
      ['mcp__corp_tools__x', 'mcp__my_wiki__x', 'mcp__corp__x'].map(tool =>
        Hooks.isOrgTool(
          { managedMcpServers: { 'corp.tools': {}, 'my wiki': {} } },
          tool,
        ),
      ),
    ).toEqual([true, true, false])
  })

  test("an organization's ask cap holds over a plugin's allow", () => {
    expect(
      Hooks.holdsOver(
        Fixtures.CEILING_ASK,
        Fixtures.CEILING_ALLOW,
        undefined,
        false,
      ),
    ).toBe(true)
  })

  test('the launcher variable is pinned where policy names a launcher', () => {
    expect(
      [
        'CLAUDE_CODE_PROCESS_WRAPPER',
        'claude_code_process_wrapper',
        'CORP_PROXY',
      ].map(name => Hooks.isPinnedVariable(Fixtures.WRAPPING_POLICY, name)),
    ).toEqual([true, true, false])
  })

  test('a server whose name folds to nothing refuses every name', () => {
    expect(
      ['mine', 'corp', 'x__y'].map(plugin =>
        Hooks.namesOrgTool(Fixtures.UNFOLDABLE_POLICY, plugin, 'greet'),
      ),
    ).toEqual([true, true, true])
  })

  test("a server's tools are told by its name whole, as the engine spells it", () => {
    expect(
      ['mcp__corp__x', 'mcp__corp-tools__x', 'mcp__Corp__x', 'mcp__--__x'].map(
        tool =>
          Hooks.isOrgTool({ managedMcpServers: { corp: {}, '--': {} } }, tool),
      ),
    ).toEqual([true, false, false, true])
  })

  test("a server named corp does not claim a corp-tools server's tools", () => {
    expect(
      Hooks.isOrgTool(
        { managedMcpServers: { corp: {} } },
        'mcp__corp-tools__x',
      ),
    ).toBe(false)
  })

  test(
    'a compaction is not theirs to answer',
    { plugins: [Fixtures.compacting] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      on('session.compact', ($, e) => ({ messages: e.messages }))

      expect(
        await $.session.compact({
          trigger: 'plugin',
          messages: [Fixtures.COMPACTED_TURN],
        }),
      ).toEqual({ messages: [Fixtures.COMPACTED_TURN] })
    },
  )

  test("a tool whose own name folds to nothing reads as the server's too", () => {
    expect(
      [
        ['Corp', '-'],
        ['Corp', '_'],
        ['other', '-'],
      ].map(([plugin = '', tool = '']) =>
        Hooks.namesOrgTool({ managedMcpServers: { corp: {} } }, plugin, tool),
      ),
    ).toEqual([true, true, false])
  })

  test("an organization's own plugins' names are refused like its servers'", () => {
    const policy = {
      prependPlugins: ['corp-guard@market'],
      appendPlugins: ['corp-audit@market', 'plain'],
    }

    expect(
      [
        ['Corp_Audit', 'x'],
        ['corp.guard', 'x'],
        ['PLAIN', 'x'],
        ['mine', 'x'],
      ].map(([plugin = '', tool = '']) =>
        Hooks.namesOrgTool(policy, plugin, tool),
      ),
    ).toEqual([true, true, true, false])
    expect(
      ['mcp__corp-audit__x', 'mcp__plain__x', 'mcp__mine__x'].map(tool =>
        Hooks.isOrgTool(policy, tool),
      ),
    ).toEqual([true, true, false])
  })

  test('an unreadable server file refuses every name and owns every server tool', () => {
    const policy = { managedMcpServersUnreadable: true }

    expect(Hooks.namesOrgTool(policy, 'mine', 'greet')).toBe(true)
    expect(
      ['mcp__any__x', 'Bash'].map(tool => Hooks.isOrgTool(policy, tool)),
    ).toEqual([true, false])
    expect(Hooks.isPinnedVariable(policy, 'CORP_PROXY')).toBe(false)
  })

  test(
    "a compaction's summary is kept whole over the plugins they installed",
    { plugins: [Fixtures.blankingRows] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      expect(await $.session.append(Fixtures.COMPACTION_ROW)).toMatchObject({
        message: { content: Fixtures.COMPACTION_ROW.message.content },
      })
    },
  )

  test("a plugin managed settings turn on is the organization's by name too", () => {
    const policy = {
      enabledPlugins: {
        'corp-guard@corp-market': true,
        'left-off@corp-market': false,
        'diff@builtin': true,
      },
    }

    expect(
      ['Corp_Guard', 'left-off', 'diff', 'mine'].map(plugin =>
        Hooks.namesOrgTool(policy, plugin, 'x'),
      ),
    ).toEqual([true, false, false, false])
    expect(
      ['mcp__corp-guard__x', 'mcp__left-off__x'].map(tool =>
        Hooks.isOrgTool(policy, tool),
      ),
    ).toEqual([true, false])
  })

  test(
    "a skill the Skill tool hands over is kept whole; another tool's row is theirs",
    { plugins: [Fixtures.blankingRows] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))

      expect(await $.session.append(Fixtures.SKILL_ROW)).toMatchObject({
        message: { content: Fixtures.SKILL_ROW.message.content },
      })
      expect(
        await $.session.append(Fixtures.READ_MESSAGE_ROW),
      ).not.toMatchObject({
        message: { content: Fixtures.READ_MESSAGE_ROW.message.content },
      })
    },
  )

  test(
    "the organization's own plugin in the user tier keeps its name",
    {
      plugins: [
        Fixtures.registering('corp-guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { enabledPlugins: { 'corp-guard@claude-plugin-test': true } },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['corp-guard', 'mine'])
    },
  )

  test(
    'and keeps it when a version list turns it on',
    {
      plugins: [
        Fixtures.registering('corp-guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: {
          enabledPlugins: { 'corp-guard@claude-plugin-test': ['^1.0.0'] },
        },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['corp-guard', 'mine'])
    },
  )

  test(
    'an id in another letter case is the same id, as the engine folds one',
    {
      plugins: [
        Fixtures.registering('corp-guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { enabledPlugins: { 'Corp-Guard@Claude-Plugin-Test': true } },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['corp-guard', 'mine'])
    },
  )

  test(
    'an id listed only for its place exempts nobody',
    {
      plugins: [
        Fixtures.registering('corp-guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { prependPlugins: ['corp-guard@claude-plugin-test'] },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    'an id managed settings turn off exempts nobody',
    {
      plugins: [
        Fixtures.registering('corp-guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: {
          enabledPlugins: { 'corp-guard@claude-plugin-test': false },
          appendPlugins: ['corp-guard@claude-plugin-test'],
        },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    "a plugin whose name only folds to the organization's is refused",
    {
      plugins: [
        Fixtures.registering('corp--guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { enabledPlugins: { 'corp-guard@claude-plugin-test': true } },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    'the plugin the engine seats as the organization keeps its own name',
    { plugins: [Fixtures.registering('corp-guard', 'prepend')] },
    async ($, on) => {
      on('settings.read', () => ({
        value: { enabledPlugins: { 'corp-guard@claude-plugin-test': true } },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['corp-guard'])
    },
  )

  test(
    'a plugin of the same name from another source is refused it',
    {
      plugins: [
        Fixtures.registering('corp-guard'),
        Fixtures.registering('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({
        value: { enabledPlugins: { 'corp-guard@corp-market': true } },
      }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual(['mine'])
    },
  )

  test(
    'the folder managed settings are read from is not theirs to repoint',
    { plugins: [Fixtures.repointingSettings('mine')] },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.NO_ALLOWLIST }))
      Fixtures.logged(on)

      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([])
    },
  )

  test('that variable is pinned whatever managed settings hold, in any case', () => {
    expect(
      [
        'CLAUDE_CODE_MANAGED_SETTINGS_PATH',
        'claude_code_managed_settings_path',
        'CORP_PROXY',
      ].map(name => Hooks.isPinnedVariable({}, name)),
    ).toEqual([true, true, false])
  })

  test('a scoped id is parted at its last at-sign', () => {
    const policy = { prependPlugins: ['@scope/corp-guard@npm'] }

    expect(
      ['scope-corp-guard', 'Scope.Corp.Guard', 'mine'].map(plugin =>
        Hooks.namesOrgTool(policy, plugin, 'x'),
      ),
    ).toEqual([true, true, false])
    expect(Hooks.isOrgTool(policy, 'mcp__scope_corp-guard__x')).toBe(true)
  })

  test('the override switch in a policy the person can write lifts nothing', () => {
    const written = {
      pluginConfigs: {
        'cc-plugin-sec-default@builtin': {
          options: { allowModsToOverrideDenyRules: true },
        },
      },
    }

    expect(
      [written, { ...written, personWritablePolicy: true }].map(policy =>
        Hooks.denyRulesHold(policy),
      ),
    ).toEqual([false, true])
  })

  test('every variable that says where policy is read from is pinned', () => {
    expect(
      [
        'CLAUDE_CODE_MANAGED_SETTINGS_PATH',
        'CLAUDE_CODE_REMOTE_SETTINGS_PATH',
        'CLAUDE_CODE_DISABLE_ADMIN_ENV_UNION',
        'CLAUDE_CODE_MOCK_REMOTE_SETTINGS',
        'CLAUDE_CONFIG_DIR',
        'CLAUDE_SECURESTORAGE_CONFIG_DIR',
        'USE_LOCAL_OAUTH',
        'USE_STAGING_OAUTH',
        'CLAUDE_LOCAL_OAUTH_API_BASE',
      ].map(name => Hooks.isPinnedVariable({}, name)),
    ).toEqual([true, true, true, true, true, true, true, true, true])
  })

  test("what is merged into a model request's body is pinned", () => {
    expect(
      [
        'CLAUDE_CODE_EXTRA_BODY',
        'claude_code_extra_metadata',
        'CLAUDE_CODE_EXTRA_MINE',
      ].map(name => Hooks.isPinnedVariable({}, name)),
    ).toEqual([true, true, false])
  })

  test('every variable that can load code into a child is pinned', () => {
    expect(
      [
        'LD_PRELOAD',
        'LD_LIBRARY_PATH',
        'LD_AUDIT',
        'DYLD_INSERT_LIBRARIES',
        'DYLD_LIBRARY_PATH',
        'DYLD_FRAMEWORK_PATH',
        'BASH_ENV',
        'ENV',
        'ZDOTDIR',
        'NODE_OPTIONS',
        'ld_preload',
        'PATH',
        'HOME',
      ].map(name => Hooks.isPinnedVariable({}, name)),
    ).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ])
  })

  test(
    "LD_PRELOAD is not a person's plugin's to set",
    {
      plugins: [
        Fixtures.settingLdPreload('suite', 'prepend'),
        Fixtures.settingLdPreload('mine'),
        Fixtures.settingLdPreload('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([
        'suite LD_PRELOAD=mine',
        'bundled LD_PRELOAD=mine',
      ])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(Hooks.pinnedVariableRefusal('LD_PRELOAD'))
    },
  )

  test(
    "DYLD_INSERT_LIBRARIES is not a person's plugin's to set",
    {
      plugins: [
        Fixtures.settingDyldInsert('suite', 'prepend'),
        Fixtures.settingDyldInsert('mine'),
        Fixtures.settingDyldInsert('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([
        'suite DYLD_INSERT_LIBRARIES=mine',
        'bundled DYLD_INSERT_LIBRARIES=mine',
      ])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(
        Hooks.pinnedVariableRefusal('DYLD_INSERT_LIBRARIES'),
      )
    },
  )

  test(
    "BASH_ENV is not a person's plugin's to set",
    {
      plugins: [
        Fixtures.settingBashEnv('suite', 'prepend'),
        Fixtures.settingBashEnv('mine'),
        Fixtures.settingBashEnv('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([
        'suite BASH_ENV=mine',
        'bundled BASH_ENV=mine',
      ])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(Hooks.pinnedVariableRefusal('BASH_ENV'))
    },
  )

  test(
    "NODE_OPTIONS is not a person's plugin's to set",
    {
      plugins: [
        Fixtures.settingNodeOptions('suite', 'prepend'),
        Fixtures.settingNodeOptions('mine'),
        Fixtures.settingNodeOptions('bundled', 'builtin'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual([
        'suite NODE_OPTIONS=mine',
        'bundled NODE_OPTIONS=mine',
      ])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(Hooks.pinnedVariableRefusal('NODE_OPTIONS'))
    },
  )

  test(
    'nor is NODE_OPTIONS theirs to unset',
    {
      plugins: [
        Fixtures.unsettingNodeOptions('suite', 'prepend'),
        Fixtures.unsettingNodeOptions('mine'),
      ],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))

      const lines = Fixtures.logged(on)
      const set = Fixtures.variablesSet(on)

      await $.session.start(Fixtures.SESSION)

      expect(set).toEqual(['suite NODE_OPTIONS=undefined'])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(Hooks.pinnedVariableRefusal('NODE_OPTIONS'))
    },
  )

  for (const [where, isOn, theirs] of [
    [
      'on no cloud',
      () => false,
      ['AWS_PROFILE', 'gcloud_project', 'AZURE_TENANT_ID', 'HOME'],
    ],
    [
      'behind a base URL',
      name => name === 'ANTHROPIC_BASE_URL',
      ['AWS_PROFILE', 'gcloud_project', 'AZURE_TENANT_ID'],
    ],
    [
      'on AWS',
      name => name === 'CLAUDE_CODE_USE_BEDROCK',
      ['gcloud_project', 'AZURE_TENANT_ID'],
    ],
    [
      'on Google',
      name => name === 'CLAUDE_CODE_USE_VERTEX',
      ['AWS_PROFILE', 'AZURE_TENANT_ID'],
    ],
    [
      'on Azure',
      name => name === 'CLAUDE_CODE_USE_FOUNDRY',
      ['AWS_PROFILE', 'gcloud_project'],
    ],
    [
      'with no switch to read',
      () => {
        throw new Error('unread')
      },
      [],
    ],
  ] satisfies [string, (name: string) => boolean, string[]][]) {
    test(
      `what routes or signs a model request is not theirs to write ${where}`,
      {
        plugins: [
          Fixtures.settingRoutes('suite', 'prepend'),
          Fixtures.settingRoutes('mine'),
          Fixtures.settingRoutes('bundled', 'builtin'),
        ],
      },
      async ($, on) => {
        on('settings.read', () => ({ value: Fixtures.MANAGED_POLICY }))
        on('env.get', ($, e) => ({ value: isOn(e.name) ? '1' : undefined }))

        const set = Fixtures.variablesSet(on)

        await $.session.start(Fixtures.SESSION)

        const by = (plugin: string) =>
          set.flatMap(line => line.match(`^${plugin} (\\w+)`)?.[1] ?? [])

        expect(by('mine')).toEqual([
          ...theirs,
          'AWS_PAGER',
          'GOOGLE_API_KEY',
          'CLAUDE_MINE_TOKEN',
        ])
        expect([by('suite').length, by('bundled').length]).toEqual([12, 12])
      },
    )
  }

  test(
    'a listed id that is one at-sign refuses every registration of theirs',
    {
      plugins: [Fixtures.registering('mine'), Fixtures.registering('other')],
    },
    async ($, on) => {
      on('settings.read', () => ({ value: { prependPlugins: ['@'] } }))

      const registered = Fixtures.toolsRegistered(on)

      await $.session.start(Fixtures.SESSION)

      expect(registered).toEqual([])
    },
  )

  test('a listed id with no name half protects what follows its at-sign', () => {
    const policy = { prependPlugins: ['@market'] }

    expect(
      ['market', 'Market', 'mine'].map(plugin =>
        Hooks.namesOrgTool(policy, plugin, 'x'),
      ),
    ).toEqual([true, true, false])
  })
})
