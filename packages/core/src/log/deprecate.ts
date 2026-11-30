import { getDefaultLogger } from './resolve'

const warned = new Set<string>()

/**
 * Warns that a deprecated API is in use, once per process for each key,
 * through the default logger at `warn` level
 * @param key - What is deprecated, such as `config.vad`
 * @param replacement - What to use instead, said in the warning
 */
export function deprecate(key: string, replacement: string) {
  if (warned.has(key)) return
  warned.add(key)
  getDefaultLogger().warn(`${key} is deprecated: ${replacement}`, {
    deprecation: key,
  })
}

/** Forgets the warnings already given, for tests */
export function resetDeprecations() {
  warned.clear()
}
