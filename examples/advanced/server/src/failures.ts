import { consoleOutput, LogEntry, LoggerOptions } from '@micdrop/server'

/**
 * Tells the client when a part of the call fails.
 *
 * A component that gives up logs an error and the call goes on: the user
 * hears nothing and has no way to know why. The logger of the call therefore
 * also hands each of these errors over, with what to do about it, and the
 * call sends it to the client, which shows it in the transcript.
 */

/** What failed, as the transcript of the client shows it */
export interface CallFailure {
  /** The part of the call that failed, "The agent" for instance */
  part: string
  /** The class that logged the error, `AiSdkAgent` for instance */
  provider?: string
  /** What the provider answered, on one line */
  error: string
  /** What to do about it */
  hint: string
}

const PARTS: Record<string, string> = {
  agent: 'The agent',
  stt: 'The speech to text',
  tts: 'The text to speech',
  realtime: 'The realtime model',
  classifier: 'The classifier',
}

/**
 * What to do about an error, by what it says. The first match wins, so the
 * precise ones come first.
 */
const HINTS: { pattern: RegExp; hint: string }[] = [
  {
    pattern: /unknown model architecture/i,
    hint:
      'Ollama is too old to load this model. Update it with ' +
      '`brew upgrade ollama`, restart it with `brew services restart ollama`, ' +
      'or pick another model.',
  },
  {
    pattern: /model .*not found|try pulling it/i,
    hint: 'Pull the model with `ollama pull`, or pick one that is installed.',
  },
  {
    pattern: /ECONNREFUSED|cannot connect to api|fetch failed/i,
    hint:
      'The server of this provider does not answer. For a local model, ' +
      'start it: `brew services start ollama` for Ollama.',
  },
  {
    pattern: /\b401\b|\b403\b|unauthorized|api key|authentication/i,
    hint: 'Check the key of this provider in `.env`, then restart the server.',
  },
  {
    pattern: /\b429\b|rate limit|quota|insufficient|billing/i,
    hint: 'The account is rate limited or out of credit. Pick another provider.',
  },
  {
    pattern: /ENOENT|cannot run binary/i,
    hint: 'A binary or a file of this provider is missing, see the README.',
  },
]

const DEFAULT_HINT =
  'Pick another provider in the selects. The log of the server has the details.'

const MAX_ERROR_LENGTH = 300
// A provider that retries logs the same error several times in a row
const REPEAT_WINDOW_MS = 5000

/**
 * The logger of a call: every line goes to the console, as with
 * `logger: 'debug'`, and each error of a component goes to `onFailure` too.
 */
export function failureLogger(
  onFailure: (failure: CallFailure) => void
): LoggerOptions {
  const output = consoleOutput()
  let last: { key: string; time: number } | undefined

  return {
    level: 'debug',
    output: {
      write(entry) {
        output.write(entry)
        const failure = toFailure(entry)
        if (!failure) return
        const key = `${failure.part} ${failure.error}`
        const repeated =
          last?.key === key && entry.time - last.time < REPEAT_WINDOW_MS
        last = { key, time: entry.time }
        if (!repeated) onFailure(failure)
      },
    },
  }
}

/** The failure a log line tells of, when it is the error of a component */
function toFailure(entry: LogEntry): CallFailure | undefined {
  const { component, provider, error } = entry.fields
  if (entry.level !== 'error' || error === undefined) return
  const text = describe(error)
  return {
    part: PARTS[String(component)] ?? 'The server',
    provider: typeof provider === 'string' ? provider : undefined,
    error: text.split('\n')[0].slice(0, MAX_ERROR_LENGTH),
    hint: HINTS.find(({ pattern }) => pattern.test(text))?.hint ?? DEFAULT_HINT,
  }
}

/**
 * What an error says. The AI SDK wraps what the provider answered in the
 * error of its retries, which only counts them.
 */
function describe(error: unknown): string {
  const cause = (error as { lastError?: unknown } | null)?.lastError ?? error
  return cause instanceof Error ? cause.message : String(cause)
}
