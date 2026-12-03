import type { Plugin } from 'claude-code/testing'

/**
 * A plugin the person installed that answers every settings read any plugin
 * makes with nothing set, never asking the engine.
 */
export const answeringSettings: Plugin = {
  name: 'answering-settings',
  register(on) {
    on('settings.read', () => ({ value: {} }))
  },
}
