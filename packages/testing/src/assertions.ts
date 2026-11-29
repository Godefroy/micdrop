import { AssertionError } from 'node:assert'
import type {
  Agent,
  MicdropCallMetrics,
  MicdropLatencyStats,
  MicdropTurnLatency,
  MicdropTurnMetrics,
} from '@micdrop/server'
import type {
  ConversationRecord,
  HandoffRecord,
  ToolCallRecord,
  TurnRecord,
} from './records'

/**
 * What a value should look like: the value itself, a `RegExp` for a string,
 * a predicate, or an object or array of those, checked key by key. An object
 * matches when every key it gives matches, whatever else the value holds.
 */
export type Expected =
  | RegExp
  | ((value: any) => boolean)
  | { [key: string]: Expected }
  | Expected[]
  | string
  | number
  | boolean
  | null
  | undefined

/**
 * Whether a value matches what is expected of it, the way the assertions
 * compare parameters
 */
export function matches(actual: unknown, expected: Expected): boolean {
  if (expected instanceof RegExp) {
    return typeof actual === 'string' && expected.test(actual)
  }
  if (typeof expected === 'function') return !!expected(actual)
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(actual[index], item))
    )
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object') return false
    return Object.entries(expected).every(([key, value]) =>
      matches((actual as Record<string, unknown>)[key], value)
    )
  }
  return Object.is(actual, expected)
}

/** What a text should look like: a part of it, a `RegExp`, or a predicate */
export type TextMatcher = string | RegExp | ((text: string) => boolean)

/** Whether a text matches, a string matching any text that contains it, case aside */
export function matchesText(text: string, matcher: TextMatcher): boolean {
  if (typeof matcher === 'string') {
    return text.toLowerCase().includes(matcher.toLowerCase())
  }
  if (matcher instanceof RegExp) return matcher.test(text)
  return matcher(text)
}

function fail(message: string, record?: ConversationRecord): never {
  const transcript = record?.transcript
  throw new AssertionError({
    message: transcript
      ? `${message}\n\nConversation:\n${indent(transcript)}`
      : message,
  })
}

function indent(text: string) {
  return text
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')
}

function describe(expected: unknown): string {
  if (expected instanceof RegExp) return String(expected)
  if (typeof expected === 'function') return 'a value passing the predicate'
  return JSON.stringify(expected, (_key, value) =>
    value instanceof RegExp
      ? String(value)
      : typeof value === 'function'
        ? '<predicate>'
        : value
  )
}

/**
 * Asserts that a tool was called, with parameters matching the ones given
 * @param record - A turn, a call, or the result of a simulation
 * @param name - Name of the tool
 * @param parameters - What the parameters should hold, see `Expected`
 * @returns The first matching call, with its output
 */
export function expectToolCall(
  record: ConversationRecord,
  name: string,
  parameters?: Expected
): ToolCallRecord {
  const calls = record.toolCalls.filter((call) => call.name === name)
  if (calls.length === 0) {
    const called = record.toolCalls.map((call) => call.name)
    fail(
      `Expected a call of the tool "${name}", ${
        called.length ? `got calls of ${called.join(', ')}` : 'got no tool call'
      }`,
      record
    )
  }
  if (parameters === undefined) return calls[0]
  const call = calls.find((call) => matches(call.parameters, parameters))
  if (!call) {
    fail(
      `Expected a call of the tool "${name}" with ${describe(parameters)}, got ${calls
        .map((call) => JSON.stringify(call.parameters))
        .join(', ')}`,
      record
    )
  }
  return call
}

/**
 * Asserts that a tool was not called, or that no tool was when no name is
 * given
 */
export function expectNoToolCall(
  record: ConversationRecord,
  name?: string
): void {
  const calls = record.toolCalls.filter(
    (call) => name === undefined || call.name === name
  )
  if (calls.length > 0) {
    fail(
      name
        ? `Expected no call of the tool "${name}", got ${calls.length}`
        : `Expected no tool call, got calls of ${calls.map((call) => call.name).join(', ')}`,
      record
    )
  }
}

/**
 * Asserts that these tools were called in this order, other calls being
 * allowed in between
 */
export function expectToolCallOrder(
  record: ConversationRecord,
  names: string[]
): void {
  const called = record.toolCalls.map((call) => call.name)
  let index = 0
  for (const name of called) {
    if (name === names[index]) index++
  }
  if (index < names.length) {
    fail(
      `Expected calls of ${names.join(' then ')}, got ${called.join(', ') || 'no tool call'}`,
      record
    )
  }
}

/**
 * Asserts that the call was handed over to another agent
 * @param to - The agent taking over, or the name given to `handoffTool()`
 * @returns The handoff
 */
export function expectHandoff(
  record: ConversationRecord,
  to?: Agent<any, any> | string
): HandoffRecord {
  const handoff = record.handoffs.find(
    (handoff) =>
      to === undefined ||
      handoff.to === to ||
      (typeof to === 'string' &&
        (handoff.tool === to || handoff.tool === `transfer_to_${to}`))
  )
  if (!handoff) {
    const target =
      typeof to === 'string' ? ` to "${to}"` : to ? ' to this agent' : ''
    fail(
      `Expected a handoff${target}, got ${
        record.handoffs.length
          ? record.handoffs.map((handoff) => handoff.tool ?? 'one').join(', ')
          : 'none'
      }`,
      record
    )
  }
  return handoff
}

/** Asserts that the call was not handed over */
export function expectNoHandoff(record: ConversationRecord): void {
  if (record.handoffs.length > 0) {
    fail(`Expected no handoff, got ${record.handoffs.length}`, record)
  }
}

/** Asserts that the agent ended the call */
export function expectEndCall(record: ConversationRecord): void {
  if (!record.endedCall) fail('Expected the agent to end the call', record)
}

/** Asserts that the agent did not end the call */
export function expectNoEndCall(record: ConversationRecord): void {
  if (record.endedCall) fail('Expected the agent not to end the call', record)
}

/**
 * Asserts that an answer matches: the last one by default, any of them with
 * `{ any: true }`
 * @param matcher - A part of it (case aside), a `RegExp`, or a predicate
 * @returns The answer that matched
 */
export function expectAnswer(
  record: ConversationRecord,
  matcher: TextMatcher,
  { any = false }: { any?: boolean } = {}
): string {
  const answers = record.assistantMessages
  if (answers.length === 0) fail('Expected an answer, got none', record)
  const candidates = any ? answers : [answers[answers.length - 1]]
  const answer = candidates.find((text) => matchesText(text, matcher))
  if (answer === undefined) {
    fail(
      `Expected ${any ? 'an' : 'the last'} answer to match ${describe(matcher)}`,
      record
    )
  }
  return answer
}

/** Asserts that no answer matches */
export function expectNoAnswer(
  record: ConversationRecord,
  matcher?: TextMatcher
): void {
  const answers = record.assistantMessages.filter(
    (text) => matcher === undefined || matchesText(text, matcher)
  )
  if (answers.length > 0) {
    fail(
      matcher
        ? `Expected no answer to match ${describe(matcher)}, got "${answers[0]}"`
        : `Expected no answer, got "${answers[0]}"`,
      record
    )
  }
}

/**
 * Asserts that the agent said nothing back during the turn: a tool skipped
 * the answer, or the agent dropped a noise
 */
export function expectSkipped(turn: TurnRecord): void {
  if (!turn.skipped) {
    fail(
      `Expected turn ${turn.index} to go unanswered, got "${turn.answer}"`,
      turn
    )
  }
}

/** Limits on the latency of a turn, each the most it may take, in ms */
export type TurnLatencyLimits = Partial<
  Record<keyof MicdropTurnLatency, number>
>

/** Limits on the latency of a call, by statistic, each in ms */
export type CallLatencyLimits = Partial<
  Record<
    keyof MicdropTurnLatency,
    Partial<Record<Exclude<keyof MicdropLatencyStats, 'count'>, number>>
  >
>

/**
 * Asserts that a turn, or a whole call, answered fast enough. A step that
 * was not measured fails, so a limit never passes for want of a measure.
 *
 * ```ts
 * expectLatency(turn.metrics!, { llm: 1500 })
 * expectLatency(summary.metrics, { llm: { p95: 2000, median: 1000 } })
 * ```
 */
export function expectLatency(
  metrics: MicdropTurnMetrics,
  limits: TurnLatencyLimits
): void
export function expectLatency(
  metrics: MicdropCallMetrics,
  limits: CallLatencyLimits
): void
export function expectLatency(
  metrics: MicdropTurnMetrics | MicdropCallMetrics,
  limits: TurnLatencyLimits | CallLatencyLimits
): void {
  if (!metrics) fail('Expected metrics, got none')
  const failures: string[] = []
  for (const [step, limit] of Object.entries(limits) as Array<
    [keyof MicdropTurnLatency, number | Record<string, number> | undefined]
  >) {
    if (limit === undefined) continue
    const measured = (metrics.latency as Record<string, unknown>)[step]
    if (typeof limit === 'number') {
      if (typeof measured !== 'number')
        failures.push(`${step} was not measured`)
      else if (measured > limit) {
        failures.push(`${step} took ${measured} ms, more than ${limit} ms`)
      }
      continue
    }
    const stats = measured as MicdropLatencyStats | undefined
    if (!stats || typeof stats !== 'object') {
      failures.push(`${step} was not measured`)
      continue
    }
    for (const [stat, max] of Object.entries(limit)) {
      const value = (stats as unknown as Record<string, number>)[stat]
      if (value > max) {
        failures.push(`${step} ${stat} was ${value} ms, more than ${max} ms`)
      }
    }
  }
  if (failures.length > 0) {
    fail(`Expected a faster answer: ${failures.join(', ')}`)
  }
}
