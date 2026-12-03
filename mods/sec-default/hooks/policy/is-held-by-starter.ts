import type { EngineInterface } from 'claude-code'

import { ON } from './is-cloud-variable-in-use.js'

/**
 * Whether the session's starter holds it to auto mode, restricts the person's
 * own config, turned bypass mode off in the settings it passed, or started it
 * in the cloud, where the policy read can lack what the organization set.
 * True where any of them cannot be read.
 *
 * The variables are the launch's: no settings file or plugin sets them. Any of
 * the three cloud ones tells, as a launch can blank one and keep the others.
 * `isHosted` holds whatever they read, and is asked last as the costliest read.
 */
export function isHeldByStarter($: EngineInterface): Promise<boolean> {
  return Promise.all([
    $.env.get('CLAUDE_CODE_BRIDGE_CHILD_HELD_TO_AUTO'),
    $.env.get('CLAUDE_CODE_RESTRICT_PERSONAL_CONFIG'),
    $.env.get('CLAUDE_CODE_REMOTE'),
    $.env.get('CLAUDE_CODE_REMOTE_SESSION_ID'),
    $.env.get('CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE'),
    $.settings.read({ source: 'flag' }),
  ])
    .then(
      async ([held, restricted, remote, id, type, { permissions }]) =>
        ON.test(held ?? '') ||
        ON.test(restricted ?? '') ||
        ON.test(remote ?? '') ||
        Boolean(id?.trim() || type?.trim()) ||
        Object.hasOwn(Object(permissions), 'disableBypassPermissionsMode') ||
        (await $.session.info()).isHosted !== false,
    )
    .catch(() => true)
}
