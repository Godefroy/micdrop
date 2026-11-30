import { consoleOutput, readEnv } from './consoleOutput'
import { deprecate } from './deprecate'
import {
  type ExternalLogger,
  isLogThreshold,
  type LegacyLogger,
  type LogEntry,
  type LogFields,
  type LogLevel,
  type LogOutput,
  type LogSink,
  type LogThreshold,
  levelValue,
} from './types'

export interface LoggerOptions {
  /**
   * The lowest level kept. By default, the one `MICDROP_LOG` gives, or
   * `info`. An output that knows its own level, such as pino or winston, is
   * also asked before each line.
   */
  level?: LogThreshold
  /**
   * Where the lines go: a function receiving each entry, a logger of the
   * application (pino, winston, bunyan, consola, `console`...), or an
   * output. The console, in a compact form, by default.
   */
  output?: LogSink | LogOutput | ExternalLogger | LegacyLogger
  /** Fields added to every line, the id of a user for instance */
  fields?: LogFields
}

/** What a logger and its children share: the level and the output */
interface LoggerCore {
  threshold: number
  level: LogThreshold
  output: LogOutput
}

/**
 * Logs with levels and fields. Children add their own fields, the call and
 * component they log for, and share the level and output of their root.
 *
 * Nothing is computed for a line below the level: guard a costly field with
 * `isEnabled()`.
 */
export class Logger {
  /** @deprecated The name given to the constructor, now the `name` field */
  readonly name?: string

  private core: LoggerCore
  private parent?: Logger
  private ownFields: LogFields

  constructor(options?: LoggerOptions)
  /**
   * @deprecated Configure logging with the `logger` option of
   * `MicdropServer`, or with `MICDROP_LOG`. A named logger keeps every line
   * from `debug` up.
   */
  constructor(name: string)
  constructor(options: LoggerOptions | string = {}) {
    if (typeof options === 'string') {
      deprecate(
        'new Logger(name)',
        'pass `logger` to MicdropServer or MicdropClient, or set MICDROP_LOG'
      )
      this.name = options
      options = { level: envLevel() ?? 'debug', fields: { name: options } }
    }
    const output = toOutput(options.output)
    const level = options.level ?? envLevel() ?? defaultLevelFor(output)
    this.core = { level, threshold: levelValue(level), output }
    this.ownFields = { ...options.fields }
    // A subclass of the class that came before levels overrides log() to
    // receive the lines
    if (this.log !== Logger.prototype.log) {
      this.core.output = legacyOutput(this as LegacyLogger, this.log)
    }
  }

  /** The lowest level kept, shared with the children */
  get level(): LogThreshold {
    return this.core.level
  }

  set level(level: LogThreshold) {
    if (!isLogThreshold(level)) {
      throw new Error(`Unknown log level "${level}"`)
    }
    this.core.level = level
    this.core.threshold = levelValue(level)
  }

  /** The fields of this logger, with those of its parents */
  get fields(): LogFields {
    return this.parent
      ? { ...this.parent.fields, ...this.ownFields }
      : { ...this.ownFields }
  }

  /** Whether a line of this level goes anywhere */
  isEnabled(level: LogLevel): boolean {
    if (levelValue(level) < this.core.threshold) return false
    return this.core.output.isEnabled?.(level) ?? true
  }

  trace(message: string, fields?: LogFields) {
    this.write('trace', message, fields)
  }

  debug(message: string, fields?: LogFields) {
    this.write('debug', message, fields)
  }

  info(message: string, fields?: LogFields) {
    this.write('info', message, fields)
  }

  warn(message: string, fields?: LogFields) {
    this.write('warn', message, fields)
  }

  error(message: string, fields?: LogFields) {
    this.write('error', message, fields)
  }

  /** A logger adding fields to every line, sharing this one's level and output */
  child(fields: LogFields): Logger {
    const child = Object.create(Logger.prototype) as Logger
    child.core = this.core
    child.parent = this
    child.ownFields = { ...fields }
    return child
  }

  /**
   * Adds fields to every line of this logger and of its children, the ids of
   * a trace for instance
   */
  addFields(fields: LogFields) {
    Object.assign(this.ownFields, fields)
  }

  /**
   * Logs at `debug` level, as loggers did before levels: a string first
   * becomes the message, objects become fields.
   * @deprecated Use `debug()`, `info()`, `warn()` or `error()`
   */
  log(...message: any[]) {
    deprecate(
      'log()',
      'use logger.debug(), info(), warn() or error(), with the data in fields'
    )
    if (!this.isEnabled('debug')) return
    const [text, fields] = fromArgs(message)
    this.write('debug', text, fields)
  }

  private write(level: LogLevel, message: string, fields?: LogFields) {
    if (!this.isEnabled(level)) return
    const entry: LogEntry = {
      level,
      message,
      fields: fields ? { ...this.fields, ...fields } : this.fields,
      time: Date.now(),
    }
    try {
      this.core.output.write(entry)
    } catch {
      // A failing output never breaks the call it logs
    }
  }
}

/** The level `MICDROP_LOG` gives, in a process or in the local storage of a browser */
export function envLevel(): LogThreshold | undefined {
  let value: unknown = readEnv()?.MICDROP_LOG
  if (value === undefined) {
    try {
      value = (globalThis as any).localStorage?.getItem('MICDROP_LOG')
    } catch {
      // Storage refused, in a sandboxed frame for instance
    }
  }
  if (typeof value !== 'string' || value === '') return undefined
  const level = value.trim().toLowerCase()
  if (isLogThreshold(level)) return level
  if (level === 'true' || level === '1' || level === 'on') return 'debug'
  if (level === 'false' || level === '0' || level === 'off') return 'silent'
  return undefined
}

/**
 * Turns a line logged the way loggers did before levels into a message and
 * fields: a string first becomes the message, objects become fields, errors
 * the `error` field
 */
export function fromArgs(args: unknown[]): [string, LogFields | undefined] {
  let message = ''
  let rest = args
  if (typeof args[0] === 'string') {
    message = args[0]
    rest = args.slice(1)
  }
  let fields: LogFields | undefined
  const extra: unknown[] = []
  for (const value of rest) {
    if (value instanceof Error) {
      fields = { ...fields, error: value }
    } else if (isPlainObject(value)) {
      fields = { ...fields, ...value }
    } else if (value !== null && typeof value === 'object') {
      extra.push(value)
    } else {
      message += `${message === '' ? '' : ' '}${String(value)}`
    }
  }
  if (extra.length > 0) fields = { ...fields, args: extra }
  return [message, fields]
}

function isPlainObject(value: unknown): value is LogFields {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Explicit outputs that cannot tell their level get the call, not each chunk.
 * A logger of the kind that came before levels received every line but the
 * chunks, and still does.
 */
function defaultLevelFor(output: LogOutput): LogThreshold {
  if (output === defaultConsole) return 'info'
  if (legacyOutputs.has(output)) return 'debug'
  return output.isEnabled ? 'trace' : 'info'
}

const legacyOutputs = new WeakSet<LogOutput>()

const defaultConsole = consoleOutput()

/** Turns whatever is given as an output into one */
export function toOutput(output: LoggerOptions['output']): LogOutput {
  if (output === undefined) return defaultConsole
  if (typeof output === 'function') return { write: output }
  if (output === globalThis.console) return defaultConsole
  if (typeof (output as LogOutput).write === 'function') {
    return output as LogOutput
  }
  if (isExternalLogger(output)) return externalOutput(output)
  if (typeof (output as LegacyLogger).log === 'function') {
    const legacy = output as LegacyLogger
    return legacyOutput(legacy, legacy.log)
  }
  throw new Error(
    'Micdrop logger: unknown output, give a function, a logger with debug(), info(), warn() and error(), or a LogOutput'
  )
}

export function isExternalLogger(value: unknown): value is ExternalLogger {
  const logger = value as ExternalLogger
  return (
    typeof logger === 'object' &&
    logger !== null &&
    typeof logger.debug === 'function' &&
    typeof logger.info === 'function' &&
    typeof logger.warn === 'function' &&
    typeof logger.error === 'function'
  )
}

/**
 * Whether a logger takes its fields first and its message second, as pino
 * and bunyan do, rather than the message first, as winston and the console
 */
function takesFieldsFirst(logger: any): boolean {
  // pino, and the loggers of Fastify requests, which are pino children
  if (typeof logger.bindings === 'function' && 'levelVal' in logger) {
    return true
  }
  // bunyan
  return typeof logger.fields === 'object' && Array.isArray(logger.streams)
}

/** Context fields the loggers of the past never received */
const CONTEXT_FIELDS = ['callId', 'component', 'provider', 'name']

/**
 * Logs through a logger of the application. pino and bunyan receive
 * `(fields, message)`, the others `(message, fields)`.
 */
function externalOutput(logger: ExternalLogger): LogOutput {
  const fieldsFirst = takesFieldsFirst(logger)
  const methodOf = (level: LogLevel): keyof ExternalLogger =>
    level === 'trace' && typeof logger.trace !== 'function' ? 'debug' : level
  return {
    isEnabled:
      typeof logger.isLevelEnabled === 'function'
        ? (level) => logger.isLevelEnabled!(methodOf(level))
        : undefined,
    write({ level, message, fields }) {
      const method = logger[methodOf(level)] as (...args: unknown[]) => void
      if (fieldsFirst) method.call(logger, fields, message)
      else if (Object.keys(fields).length > 0) {
        method.call(logger, message, fields)
      } else method.call(logger, message)
    },
  }
}

/**
 * Logs through an object with only a `log` method, as loggers were before
 * levels. It receives the message, then the fields of the line, or its error
 * alone, without the context it never had.
 */
function legacyOutput(
  logger: LegacyLogger,
  log: (...message: any[]) => void
): LogOutput {
  const output: LogOutput = {
    write({ message, fields }) {
      const own: LogFields = {}
      for (const key in fields) {
        if (!CONTEXT_FIELDS.includes(key)) own[key] = fields[key]
      }
      const keys = Object.keys(own)
      if (keys.length === 0) log.call(logger, message)
      else if (keys.length === 1 && keys[0] === 'error') {
        log.call(logger, message, own.error)
      } else log.call(logger, message, own)
    },
  }
  legacyOutputs.add(output)
  return output
}
