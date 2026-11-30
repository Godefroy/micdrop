import { AssertionError } from 'node:assert'
import type { MicdropConfig } from '@micdrop/server'
import { matchesText, TextMatcher } from './assertions'
import type { TurnRecord } from './records'
import type { ConfigSource } from './SimulatedCall'
import { TestCall, TestCallOptions } from './TestCall'

/** A line of the conversation, as the simulated caller reads it */
export interface CallerMessage {
  /** Who said it: the caller, or the agent under test */
  role: 'caller' | 'agent'
  content: string
}

/** What the simulated caller is given before each of its turns */
export interface CallerContext {
  /** What was said so far, the opening line of the agent included */
  messages: CallerMessage[]
  /** Rank of the turn the caller is about to take, from 1 */
  turn: number
  /** The call, for a caller that reads more than what was said */
  call: TestCall
}

/**
 * What the caller does: say something, or hang up, with a goodbye or
 * without. `null` hangs up.
 */
export type CallerReply = string | { say?: string; hangUp?: boolean } | null

/**
 * The user of a simulated conversation. `aiSdkCaller()` from
 * `@micdrop/testing/ai-sdk` makes one with a model, any function returning
 * what to say does too.
 */
export type SimulatedCaller = (
  context: CallerContext
) => CallerReply | Promise<CallerReply>

/** What a judge decided */
export interface Verdict {
  pass: boolean
  /** Why, shown when it fails */
  reason?: string
}

/** What a judge reads */
export interface JudgeInput {
  /** What was said and done, one line per item */
  transcript: string
  /** What was said, as the caller saw it */
  messages: CallerMessage[]
  call: TestCall
}

/**
 * Decides whether the conversation went well. `aiSdkJudge()` from
 * `@micdrop/testing/ai-sdk` asks a model, any function will do.
 */
export type Judge = (
  input: JudgeInput
) => Verdict | boolean | Promise<Verdict | boolean>

export interface SimulateConversationOptions extends TestCallOptions {
  /** The config of your server, or a function building a fresh one */
  config: ConfigSource<MicdropConfig>

  /** Plays the user */
  caller: SimulatedCaller

  /** Turns of the caller before the conversation stops, 10 by default */
  maxTurns?: number

  /**
   * Stops the conversation after a turn when it returns true, on top of a
   * caller hanging up and an agent ending the call
   */
  stopWhen?: (call: TestCall, turn: TurnRecord) => boolean

  /**
   * Checks the conversation once it is over, failing it when one throws.
   * The assertions of this package fit, as do those of any test runner.
   */
  assertions?: (call: TestCall) => void | Promise<void>

  /** Judges the conversation once it is over, failing it unless all pass */
  judge?: Judge | Record<string, Judge>
}

/** Why a simulated conversation stopped */
export type SimulationEnd = 'caller' | 'agent' | 'stopWhen' | 'maxTurns'

export interface SimulationResult {
  /** Whether every assertion and every judge passed */
  passed: boolean
  /** Why the conversation stopped */
  endedBy: SimulationEnd
  /** The call, which holds the turns, tool calls, handoffs and metrics */
  call: TestCall
  /** What was said, as the caller saw it */
  messages: CallerMessage[]
  /** What was said and done, one line per item */
  transcript: string
  /** What each check decided, by name: `assertions`, `judge`, or the names given */
  verdicts: Record<string, Verdict>
}

/**
 * Lets a simulated caller talk to your agent until one of them hangs up or
 * the turns run out, then checks how it went.
 *
 * ```ts
 * const result = await simulateConversation({
 *   config: createConfig,
 *   caller: aiSdkCaller({ model, instructions: 'You want to move your appointment to Friday.' }),
 *   assertions: (call) => expectToolCall(call, 'move_appointment'),
 *   judge: aiSdkJudge({ model, criteria: 'The appointment was moved, and confirmed' }),
 * })
 * expectPassed(result)
 * ```
 */
export async function simulateConversation(
  options: SimulateConversationOptions
): Promise<SimulationResult> {
  const { config, caller, maxTurns = 10, stopWhen, assertions, judge } = options
  const call = await TestCall.start(config, options)
  let endedBy: SimulationEnd = 'maxTurns'

  try {
    for (let turn = 1; turn <= maxTurns; turn++) {
      if (call.isEnded) {
        endedBy = 'agent'
        break
      }
      const reply = await caller({
        messages: callerMessages(call),
        turn,
        call,
      })
      const { say, hangUp } = readReply(reply)
      if (say) {
        const record = await call.say(say)
        if (call.endedCall) {
          endedBy = 'agent'
          break
        }
        if (stopWhen?.(call, record)) {
          endedBy = 'stopWhen'
          break
        }
      }
      if (hangUp || !say) {
        endedBy = 'caller'
        break
      }
    }
  } finally {
    if (!call.isEnded) await call.end()
  }

  const messages = callerMessages(call)
  const verdicts: Record<string, Verdict> = {}
  if (assertions) {
    try {
      await assertions(call)
      verdicts.assertions = { pass: true }
    } catch (error: any) {
      verdicts.assertions = {
        pass: false,
        reason: error?.message ?? String(error),
      }
    }
  }
  const judges: Record<string, Judge> =
    typeof judge === 'function' ? { judge } : (judge ?? {})
  for (const [name, check] of Object.entries(judges)) {
    try {
      const verdict = await check({
        transcript: call.transcript,
        messages,
        call,
      })
      verdicts[name] =
        typeof verdict === 'boolean' ? { pass: verdict } : verdict
    } catch (error: any) {
      verdicts[name] = {
        pass: false,
        reason: `The judge failed: ${error?.message ?? String(error)}`,
      }
    }
  }

  return {
    passed: Object.values(verdicts).every((verdict) => verdict.pass),
    endedBy,
    call,
    messages,
    transcript: call.transcript,
    verdicts,
  }
}

/**
 * Asserts that a simulated conversation passed, showing why it did not and
 * the conversation
 */
export function expectPassed(result: SimulationResult): void {
  if (result.passed) return
  const reasons = Object.entries(result.verdicts)
    .filter(([, verdict]) => !verdict.pass)
    .map(([name, verdict]) => `  ${name}: ${verdict.reason ?? 'failed'}`)
    .join('\n')
  throw new AssertionError({
    message: `The simulated conversation failed (ended by ${result.endedBy}):\n${reasons}\n\nConversation:\n${result.transcript
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n')}`,
  })
}

/**
 * A caller that says its lines in order, then hangs up. Each line can wait
 * for the agent to have said something first.
 *
 * ```ts
 * scriptedCaller(['Hi', 'My order is 42', 'Thanks, bye'])
 * ```
 */
export function scriptedCaller(
  lines: Array<string | { say: string; after?: TextMatcher }>
): SimulatedCaller {
  return ({ turn, messages }) => {
    const line = lines[turn - 1]
    if (line === undefined) return null
    if (typeof line === 'string') return line
    const last = [...messages].reverse().find((m) => m.role === 'agent')
    if (line.after && !(last && matchesText(last.content, line.after))) {
      throw new AssertionError({
        message: `Expected the agent to say ${String(line.after)} before "${line.say}", it said "${last?.content ?? 'nothing'}"`,
      })
    }
    return line.say
  }
}

/** What was said, from the point of view of the caller */
function callerMessages(call: TestCall): CallerMessage[] {
  return call.messages.flatMap((message): CallerMessage[] => {
    if (message.role === 'user')
      return [{ role: 'caller', content: message.content }]
    if (message.role === 'assistant')
      return [{ role: 'agent', content: message.content }]
    return []
  })
}

function readReply(reply: CallerReply): { say?: string; hangUp: boolean } {
  if (reply === null) return { hangUp: true }
  if (typeof reply === 'string') {
    return reply.trim() ? { say: reply, hangUp: false } : { hangUp: true }
  }
  return { say: reply.say?.trim() || undefined, hangUp: !!reply.hangUp }
}
