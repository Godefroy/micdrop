import type { LogEntry, LogFields, LogLevel, LogOutput } from './types'

/** Fields shown in the prefix of a line rather than after its message */
const SCOPE_FIELDS = ['callId', 'component', 'provider', 'name']

const MAX_VALUE_LENGTH = 300

const COLORS: Record<LogLevel, string> = {
  trace: '90', // gray
  debug: '36', // cyan
  info: '32', // green
  warn: '33', // yellow
  error: '31', // red
}

export interface ConsoleOutputOptions {
  /**
   * Colors the lines. On by default when the output is a terminal, off with
   * `NO_COLOR`, forced with `FORCE_COLOR`.
   */
  colors?: boolean
  /**
   * Writes one string per line with its fields after the message, as a
   * terminal reads best, rather than handing the fields to the console as an
   * object to unfold, as a browser does. Text by default outside browsers and
   * React Native.
   */
  text?: boolean
}

/**
 * Writes the log lines to the console, in a compact form:
 *
 * ```
 * 12:04:31.270 INFO  4f2a9c1e stt/DeepgramSTT Transcript text="Hello there"
 * ```
 *
 * Warnings and errors go to `console.warn` and `console.error`, which a
 * server sends to stderr.
 */
export function consoleOutput(options: ConsoleOutputOptions = {}): LogOutput {
  const text = options.text ?? !isBrowserLike()
  const colors = text && (options.colors ?? supportsColors())
  return {
    write(entry) {
      const method = consoleMethod(entry.level)
      if (text) {
        method(formatLine(entry, colors))
        return
      }
      const { scope, rest } = splitScope(entry.fields)
      const prefix = `[Micdrop${scope ? ` ${scope}` : ''}]`
      const args: unknown[] = [`${prefix} ${entry.message}`]
      const { error, ...others } = rest
      if (Object.keys(others).length > 0) args.push(others)
      if (error !== undefined) args.push(error)
      method(...args)
    },
  }
}

/** A log line as one string, as the text console output writes it */
export function formatLine(entry: LogEntry, colors = false): string {
  const paint = (code: string, value: string) =>
    colors ? `\x1b[${code}m${value}\x1b[0m` : value
  const { scope, rest } = splitScope(entry.fields)
  const parts = [
    paint('2', formatTime(entry.time)),
    paint(COLORS[entry.level], entry.level.toUpperCase().padEnd(5)),
  ]
  if (scope) parts.push(paint('35', scope))
  parts.push(entry.message)
  let stack: string | undefined
  for (const [key, value] of Object.entries(rest)) {
    if (value === undefined) continue
    if (value instanceof Error && entry.level === 'error' && !stack) {
      stack = value.stack
    }
    parts.push(`${paint('2', `${key}=`)}${formatValue(value)}`)
  }
  const line = parts.join(' ')
  return stack ? `${line}\n${paint('2', indent(stack))}` : line
}

/** Puts the call and component in front, the other fields after */
function splitScope(fields: LogFields) {
  const callId = fields.callId
  const component = fields.component
  const provider = fields.provider
  const name = fields.name
  const scope = [
    typeof callId === 'string' ? callId : undefined,
    component && provider
      ? `${component}/${provider}`
      : (component ?? provider ?? name),
  ]
    .filter((part) => part !== undefined && part !== '')
    .join(' ')
  const rest: LogFields = {}
  for (const key in fields) {
    if (!SCOPE_FIELDS.includes(key)) rest[key] = fields[key]
  }
  return { scope, rest }
}

/** Formats a field value on one line, short enough to stay readable */
export function formatValue(value: unknown): string {
  if (typeof value === 'string') {
    const text = truncate(value)
    return text === '' || /[\s"=]/.test(text) ? JSON.stringify(text) : text
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    value === null ||
    value === undefined
  ) {
    return String(value)
  }
  if (value instanceof Error) {
    const code = (value as { code?: unknown }).code
    const text = value.message || value.name
    return JSON.stringify(code !== undefined ? `${text} (${code})` : text)
  }
  if (value instanceof Date) return value.toISOString()
  if (isBinary(value)) return `<${value.byteLength} bytes>`
  try {
    return truncate(JSON.stringify(value) ?? String(value))
  } catch {
    return String(value)
  }
}

function isBinary(value: unknown): value is { byteLength: number } {
  return (
    value instanceof ArrayBuffer ||
    (ArrayBuffer.isView(value) && !(value instanceof DataView))
  )
}

function truncate(text: string) {
  return text.length > MAX_VALUE_LENGTH
    ? `${text.slice(0, MAX_VALUE_LENGTH)}…`
    : text
}

function formatTime(time: number) {
  const date = new Date(time)
  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

function indent(text: string) {
  return text
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')
}

function consoleMethod(level: LogLevel): (...args: unknown[]) => void {
  // console.trace prints a stack, console.debug is hidden by default in
  // browsers: both verbose levels go through console.log
  switch (level) {
    case 'error':
      return console.error
    case 'warn':
      return console.warn
    case 'info':
      return console.info
    default:
      return console.log
  }
}

function isBrowserLike() {
  const scope = globalThis as any
  if (scope.window !== undefined) return true
  return scope.navigator?.product === 'ReactNative'
}

function supportsColors() {
  const env = readEnv()
  if (env?.NO_COLOR) return false
  if (env?.FORCE_COLOR && env.FORCE_COLOR !== '0') return true
  const stdout = (globalThis as any).process?.stdout
  return !!stdout?.isTTY
}

/** The environment variables, where a process has any */
export function readEnv(): Record<string, string | undefined> | undefined {
  try {
    return (globalThis as any).process?.env
  } catch {
    return undefined
  }
}
