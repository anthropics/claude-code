import type { Settings } from 'claude-code'

import { isOrgPlugin } from './is-org-plugin.js'
import {
  foldedId,
  isEnabledEntry,
} from './managed-tools-restored/is-org-tool/org-plugin-names'
import { OWN_OPTIONS_PATH, ownOption } from './own-option'
import { permissionPolicySet } from './permission-policy-set.js'

const enabledIn = (policy: Settings): string[] =>
  Object.entries(Object(policy.enabledPlugins)).flatMap(([id, value]) =>
    isEnabledEntry(value) && !id.endsWith('@builtin') ? [id] : [],
  )

const isSandboxSetInAnyTier = (sandbox: Settings): boolean => {
  const network: Settings = Object(sandbox.network)

  return (
    [
      sandbox.filesystem,
      sandbox.allowUnsandboxedCommands,
      sandbox.allowAppleEvents,
      sandbox.ripgrep,
      sandbox.bwrapPath,
      sandbox.socatPath,
      network.tlsTerminate,
      Object(network.deniedDomains)[0],
    ].some(value => value !== undefined) ||
    network.allowManagedDomainsOnly === true ||
    network.strictAllowlist === true ||
    [Object(sandbox.credentials).files]
      .flat()
      .some(file => file?.mode === 'deny')
  )
}

const isSetInAnyTier = (tier: unknown): boolean => {
  const { source, settings } = Object(tier)
  const { permissions, sandbox } = Object(settings)

  return (
    Object(permissions).denyInsteadOfPrompting === true ||
    (source !== 'hkcu' && isSandboxSetInAnyTier(Object(sandbox)))
  )
}

/**
 * The policy the rules decide by: the read itself with one managed tier.
 *
 * With several, what holds in `administratorPolicy` holds too, and a grant
 * needs both it and the read.
 */
export function policyView(read: Settings): Settings {
  const { managedTiers, administratorPolicy } = read

  if (!Array.isArray(managedTiers)) {
    return read
  }

  const both: Settings[] = [read, Object(administratorPolicy)]
  const held = (name: string): unknown =>
    both
      .map(policy => ownOption(policy, name))
      .find(value => value !== undefined && value !== false) ??
    ownOption(read, name)
  const isGranted = (name: string): boolean =>
    both.every(policy => ownOption(policy, name) === true)
  const joined = (key: string): unknown[] | undefined => {
    const lists = both.map(policy => policy[key]).filter(Array.isArray)

    return lists.length > 0 ? lists.flat() : undefined
  }
  const named = (key: string): Settings =>
    Object.assign({}, ...both.map(policy => policy[key]).toReversed())
  const isPermissionPolicySet =
    both.some(permissionPolicySet) || managedTiers.some(isSetInAnyTier)
  const enabled = both.flatMap(enabledIn)
  const keepsItsName = (one: string): boolean =>
    both.every(
      policy =>
        !isOrgPlugin(policy, one) ||
        enabledIn(policy).map(foldedId).includes(foldedId(one)),
    )
  const [configs, id, options] = OWN_OPTIONS_PATH

  return {
    ...read,
    allowedMcpServers: joined('allowedMcpServers'),
    managedMcpServers: named('managedMcpServers'),
    prependPlugins: joined('prependPlugins'),
    appendPlugins: [...(joined('appendPlugins') ?? []), ...enabled],
    enabledPlugins: Object.fromEntries(
      enabled.filter(keepsItsName).map(one => [one, true]),
    ),
    env: named('env'),
    processWrapper: both
      .map(policy => policy.processWrapper)
      .find(value => value !== undefined),
    [configs]: {
      [id]: {
        [options]: {
          allowManagedModsOnly: held('allowManagedModsOnly'),
          forceHotReloadPrompt: held('forceHotReloadPrompt'),
          allowModsToWriteUserSettings: isGranted(
            'allowModsToWriteUserSettings',
          ),
          // `false` grants nothing, and tells permissionPolicySet.
          allowModsToOverrideDenyRules:
            isGranted('allowModsToOverrideDenyRules') ||
            (isPermissionPolicySet ? false : undefined),
        },
      },
    },
  }
}
