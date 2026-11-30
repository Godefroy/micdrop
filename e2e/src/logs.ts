import { formatLine, Logger } from '@micdrop/server'
import { onTestFailed } from 'vitest'

interface LoggedProvider {
  attachLogger(parent: Logger): void
}

/**
 * Logs a provider from debug up, and prints its lines only when the test
 * fails, with the events that tell what went wrong
 */
export function captureLogs<P extends LoggedProvider>(
  provider: P,
  name: string
): P {
  const lines: string[] = []
  const logger = new Logger({
    level: 'debug',
    output: (entry) => lines.push(formatLine(entry)),
    fields: { name },
  })
  provider.attachLogger(logger)
  // A classifier has no Failed event, and listening to it changes nothing
  ;(provider as any).on('Failed', (...args: any[]) =>
    logger.warn('Failed', { args })
  )
  onTestFailed(() => {
    console.log(`\n--- Logs of ${name} ---\n${lines.slice(-100).join('\n')}`)
  })
  return provider
}

/** A logger keeping the messages of the lines, to check what was logged */
export function collectLogs(): { logger: Logger; messages: string[] } {
  const messages: string[] = []
  const logger = new Logger({
    level: 'debug',
    output: (entry) => messages.push(entry.message),
  })
  return { logger, messages }
}
