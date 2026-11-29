/**
 * How much a log line matters, from the most verbose to the most severe.
 *
 * - `trace`: every audio chunk and provider frame, to debug a stream
 * - `debug`: each step of a component, connections and state changes
 * - `info`: what happens in the call, turn by turn
 * - `warn`: something went wrong and the call carries on
 * - `error`: something failed
 */
export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error'

/** The lowest level a logger keeps, or `silent` to keep nothing */
export type LogThreshold = LogLevel | 'silent'

/** The levels, from the most verbose to the most severe */
export const LOG_LEVELS: readonly LogLevel[] = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
]

/** Structured data attached to a log line */
export type LogFields = Record<string, unknown>

/** A log line, as an output receives it */
export interface LogEntry {
  level: LogLevel
  message: string
  /** The context of the logger (call, component, provider) and the line's own fields */
  fields: LogFields
  /** When it was logged, in milliseconds since the epoch */
  time: number
}

/** A function receiving every log line kept */
export type LogSink = (entry: LogEntry) => void

/** Where the log lines go */
export interface LogOutput {
  write(entry: LogEntry): void
  /**
   * Whether the destination keeps a level, so nothing is computed for a line
   * it would drop
   */
  isEnabled?(level: LogLevel): boolean
}

/**
 * A logger of the kind applications already run: pino, winston, bunyan,
 * consola, `console`, the logger of Fastify requests...
 */
export interface ExternalLogger {
  debug(...args: any[]): void
  info(...args: any[]): void
  warn(...args: any[]): void
  error(...args: any[]): void
  trace?(...args: any[]): void
  isLevelEnabled?(level: string): boolean
}

/**
 * The shape loggers had before levels came: an object with a `log` method
 * receiving the arguments of each line
 */
export interface LegacyLogger {
  name?: string
  log(...message: any[]): void
}

const LEVEL_VALUES: Record<LogThreshold, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  silent: Infinity,
}

/** The rank of a level, higher when more severe */
export function levelValue(level: LogThreshold): number {
  return LEVEL_VALUES[level]
}

/** Whether a value names a level or `silent` */
export function isLogThreshold(value: unknown): value is LogThreshold {
  return typeof value === 'string' && value in LEVEL_VALUES
}
