import { deprecate } from './deprecate'
import { envLevel, Logger, type LoggerOptions } from './Logger'
import {
  type ExternalLogger,
  isLogThreshold,
  type LegacyLogger,
  type LogFields,
  type LogOutput,
  type LogSink,
  type LogThreshold,
} from './types'

/**
 * What Micdrop accepts as a logger:
 *
 * - `true` logs to the console from `info` up, `false` logs nothing
 * - a level, `'debug'` for instance, logs to the console from that level up
 * - a logger of the application: pino, winston, bunyan, consola, `console`,
 *   the logger of a Fastify request...
 * - a function receiving each entry
 * - the options of a `Logger`, or a `Logger`
 */
export type MicdropLoggerInput =
  | boolean
  | LogThreshold
  | LogSink
  | LogOutput
  | ExternalLogger
  | LegacyLogger
  | LoggerOptions
  | Logger

/**
 * Turns whatever is given as a logger into a `Logger`
 * @throws When it is none of the forms `MicdropLoggerInput` lists
 */
export function toLogger(input: MicdropLoggerInput): Logger {
  if (input instanceof Logger) return input
  if (input === true) return new Logger({ level: envLevel() ?? 'info' })
  if (input === false) return new Logger({ level: 'silent' })
  if (typeof input === 'string') {
    if (!isLogThreshold(input)) {
      throw new Error(
        `Micdrop logger: unknown level "${input}", use trace, debug, info, warn, error or silent`
      )
    }
    return new Logger({ level: input })
  }
  if (typeof input === 'function') return new Logger({ output: input })
  if (typeof input === 'object' && input !== null) {
    const isOptions = !hasMethods(input)
    if (isOptions) return new Logger(input as LoggerOptions)
    return new Logger({ output: input as LoggerOptions['output'] })
  }
  throw new Error('Micdrop logger: unknown logger')
}

function hasMethods(value: object) {
  return ['write', 'log', 'debug', 'info', 'warn', 'error'].some(
    (key) => typeof (value as any)[key] === 'function'
  )
}

let defaultLogger: Logger | undefined

/**
 * The logger of everything not given one: by default the console, from the
 * level `MICDROP_LOG` gives, or from `warn` up
 */
export function getDefaultLogger(): Logger {
  defaultLogger ??= new Logger({ level: envLevel() ?? 'warn' })
  return defaultLogger
}

/**
 * Replaces the logger of everything not given one, calls and components
 * created before included
 * @param input - A logger, or `undefined` to go back to the console
 */
export function setDefaultLogger(input: MicdropLoggerInput | undefined) {
  defaultLogger = input === undefined ? undefined : toLogger(input)
}

/**
 * Gives a component its logger: the one set on it, or the one attached by
 * what runs it (the server attaches the logger of the call), or the default
 * one, each scoped with the component and the provider it logs for.
 */
export class ComponentLogger {
  private explicit?: Logger
  private attached?: Logger
  private fallback?: { root: Logger; scope: string; logger: Logger }

  /**
   * @param component - What the component is to the call: `stt`, `agent`...
   * @param provider - Its name, the name of its class by default
   */
  constructor(
    public component: string,
    private provider: () => string | undefined
  ) {}

  get logger(): Logger {
    if (this.explicit) return this.explicit
    if (this.attached) return this.attached
    const root = getDefaultLogger()
    const scope = `${this.component}/${this.provider()}`
    if (this.fallback?.root !== root || this.fallback.scope !== scope) {
      this.fallback = { root, scope, logger: root.child(this.scope()) }
    }
    return this.fallback.logger
  }

  /**
   * Sets the logger of the component by hand, which wins over the one
   * attached. `undefined` removes it.
   */
  set(input: MicdropLoggerInput | undefined) {
    if (input !== undefined) {
      deprecate(
        'component.logger =',
        'pass `logger` to MicdropServer or MicdropClient, which give every component its own, or call attachLogger()'
      )
    }
    this.explicit =
      input === undefined ? undefined : toLogger(input).child(this.scope())
  }

  /** Logs under a parent, the logger of the call for instance */
  attach(parent: Logger) {
    this.attached = parent.child(this.scope())
  }

  /** Whether a logger was set by hand */
  get isSet(): boolean {
    return !!this.explicit
  }

  private scope(): LogFields {
    const provider = this.provider()
    return provider
      ? { component: this.component, provider }
      : { component: this.component }
  }
}
