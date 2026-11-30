import type { MicdropTurnMetrics } from '@micdrop/client'
import type {
  LatencySegment,
  LatencyStep,
  TimelineEvent,
  TimelineTurn,
} from './types'

/** Events the client sees on its own, timed on its clock */
const LOCAL_EVENTS = new Set<TimelineEvent['type']>([
  'userStart',
  'userStop',
  'processing',
  'assistantStart',
  'assistantStop',
  'mute',
  'unmute',
  'pause',
  'resume',
  'callStart',
  'callConnected',
  'reconnecting',
  'callStop',
  'error',
])

/**
 * Events that make no turn alone: those of the call, and the wait the client
 * starts as soon as it calls the server
 */
const CALL_EVENTS = new Set<TimelineEvent['type']>([
  'processing',
  'callStart',
  'callConnected',
  'reconnecting',
  'callStop',
  'mute',
  'unmute',
  'pause',
  'resume',
])

interface Bucket {
  events: TimelineEvent[]
  metrics?: MicdropTurnMetrics
  metricsAt?: number
  interrupted: boolean
}

const newBucket = (): Bucket => ({ events: [], interrupted: false })

/** Whether a bucket holds anything that belongs to a turn */
const hasContent = (bucket: Bucket) =>
  !!bucket.metrics ||
  bucket.events.some((event) => !CALL_EVENTS.has(event.type))

/**
 * Groups the events of a call into turns.
 *
 * The client cuts a new turn when the user starts speaking. When the server
 * forwards its metrics, each `metrics` event closes the oldest turn still
 * waiting for its own, and what the server sends goes to that same turn:
 * the server reports a turn as soon as it ends, before anything about the
 * next one, so the order of its messages is enough to pair them, whatever
 * the gap between the two clocks. What the client sees on its own, the user
 * speaking and the voice playing, goes to the latest turn.
 * @param events - The events of the call, oldest first
 * @param options.replay - The events were loaded from an export: every turn
 *   is over, the last one included
 * @returns The turns, oldest first
 */
export function buildTurns(
  events: readonly TimelineEvent[],
  options: { replay?: boolean } = {}
): TimelineTurn[] {
  // Without metrics, every event goes to the latest turn
  const serverMode = events.some((event) => event.type === 'metrics')
  const buckets: Bucket[] = [newBucket()]
  let callStopped = false
  let assistantSpeaking = false

  const current = () => buckets[buckets.length - 1]
  const awaitingMetrics = () =>
    buckets.find((bucket) => !bucket.metrics) ?? current()

  for (const event of events) {
    switch (event.type) {
      case 'callStart':
        callStopped = false
        assistantSpeaking = false
        if (hasContent(current())) buckets.push(newBucket())
        break
      case 'callStop':
        callStopped = true
        break
      case 'userStart':
        if (event.overAssistant || assistantSpeaking) {
          current().interrupted = true
        }
        if (hasContent(current())) buckets.push(newBucket())
        break
      case 'assistantStart':
        assistantSpeaking = true
        break
      case 'assistantStop':
        assistantSpeaking = false
        break
      case 'mute':
        if (assistantSpeaking) current().interrupted = true
        break
    }

    if (event.type === 'metrics') {
      const bucket = awaitingMetrics()
      bucket.metrics = event.metrics
      bucket.metricsAt = event.at
      bucket.events.push(event)
      if (bucket === current()) buckets.push(newBucket())
      continue
    }

    const local = LOCAL_EVENTS.has(event.type)
    const bucket = local || !serverMode ? current() : awaitingMetrics()
    bucket.events.push(event)
  }

  if (options.replay) callStopped = true
  return buckets
    .filter(hasContent)
    .map((bucket, i, all) =>
      toTurn(bucket, i + 1, i === all.length - 1, serverMode, callStopped)
    )
}

function toTurn(
  bucket: Bucket,
  key: number,
  isLast: boolean,
  serverMode: boolean,
  callStopped: boolean
): TimelineTurn {
  const { events, metrics } = bucket
  const turn: TimelineTurn = {
    key,
    index: metrics?.index,
    trigger: 'assistant',
    status: 'done',
    start: events[0].at,
    userSpeech: [],
    assistantVoice: [],
    transcriptCancelled: false,
    answerPartial: false,
    toolCalls: [],
    interrupted: bucket.interrupted,
    metrics,
    waterfall: [],
    errors: [],
    events,
  }

  let lastUserStop: number | undefined
  for (const event of events) {
    switch (event.type) {
      case 'userStart':
        turn.trigger = 'user'
        turn.userSpeech.push({ start: event.at })
        break
      case 'userStop': {
        const span = turn.userSpeech[turn.userSpeech.length - 1]
        if (span && span.end === undefined) span.end = event.at
        lastUserStop = event.at
        break
      }
      case 'assistantStart':
        turn.assistantVoice.push({ start: event.at })
        if (lastUserStop !== undefined && turn.feltLatency === undefined) {
          turn.feltLatency = event.at - lastUserStop
        }
        break
      case 'assistantStop': {
        const span = turn.assistantVoice[turn.assistantVoice.length - 1]
        if (span && span.end === undefined) span.end = event.at
        break
      }
      case 'message': {
        const { message } = event
        if (message.role === 'user') {
          turn.transcript = turn.transcript
            ? `${turn.transcript} ${message.content}`
            : message.content
          turn.transcriptCancelled = false
        } else if (message.role === 'assistant') {
          turn.answer = turn.answerPartial
            ? message.content
            : [turn.answer, message.content].filter(Boolean).join(' ')
          turn.answerPartial = false
        } else if (message.role === 'tool_call') {
          // Shown once, from the ToolCall event when the server sends it
          if (!turn.toolCalls.some((call) => call.name === message.toolName)) {
            turn.toolCalls.push({
              at: event.at,
              name: message.toolName,
              parameters: parseJson(message.parameters),
            })
          }
        } else if (message.role === 'tool_result') {
          const call = [...turn.toolCalls]
            .reverse()
            .find((item) => item.name === message.toolName)
          if (call && call.output === undefined) {
            call.output = parseJson(message.output)
          }
        }
        break
      }
      case 'partial':
        if (!turn.answer || turn.answerPartial) {
          turn.answer = event.content
          turn.answerPartial = true
        }
        break
      case 'userMessageCancelled':
        turn.transcriptCancelled = true
        break
      case 'toolCall': {
        const { toolCall } = event
        const known = turn.toolCalls.find(
          (call) => call.name === toolCall.name && call.output === undefined
        )
        if (known) {
          known.parameters = toolCall.parameters
          known.output = toolCall.output
        } else {
          turn.toolCalls.push({
            at: event.at,
            name: toolCall.name,
            parameters: toolCall.parameters,
            output: toolCall.output,
          })
        }
        break
      }
      case 'classification':
        turn.classification = event.classification
        break
      case 'error':
        turn.errors.push({
          at: event.at,
          code: event.code,
          message: event.message,
        })
        break
    }
  }

  if (metrics) {
    turn.trigger = metrics.trigger
    turn.interrupted = metrics.interrupted
    turn.waterfall = metricsWaterfall(metrics)
  } else if (turn.feltLatency !== undefined) {
    turn.waterfall = [{ step: 'felt', offset: 0, duration: turn.feltLatency }]
  }

  // A turn is over once a newer one started, its metrics came, or the call
  // stopped. While the server measures turns, the last one waits for its own.
  const live = !callStopped && isLast && (serverMode ? !metrics : true)
  turn.status = live ? 'live' : 'done'
  if (!live) turn.end = events[events.length - 1].at
  // A voice or a speech still going when the turn ended stops there
  if (turn.end !== undefined) {
    for (const span of [...turn.userSpeech, ...turn.assistantVoice]) {
      if (span.end === undefined) span.end = turn.end
    }
  }
  return turn
}

/**
 * Lays out the steps of the wait for an answer, from the timestamps the
 * server measured. A step that did not happen is skipped, and the time until
 * the next one goes to the step that follows.
 */
export function metricsWaterfall(
  metrics: MicdropTurnMetrics
): LatencySegment[] {
  const t = metrics.timestamps
  const origin = t.userStop ?? t.answerStart
  if (origin === undefined) return []
  const points: [keyof typeof t, number | undefined][] = [
    ['transcript', t.userStop !== undefined ? t.transcript : undefined],
    ['answerStart', t.answerStart],
    ['firstToken', t.firstToken],
    ['firstAudio', t.firstAudio],
  ]
  const segments: LatencySegment[] = []
  let previous = origin
  let previousPoint: string | undefined
  for (const [point, at] of points) {
    if (at === undefined || at < previous) continue
    const step: LatencyStep =
      point === 'transcript'
        ? 'stt'
        : point === 'answerStart'
          ? 'wait'
          : point === 'firstToken'
            ? 'llm'
            : previousPoint === 'firstToken'
              ? 'tts'
              : 'model'
    const duration = at - previous
    // A streaming transcript ready at once still tells something, a zero wait
    // does not
    if (duration > 0 || step === 'stt') {
      segments.push({ step, offset: previous - origin, duration })
    }
    previous = at
    previousPoint = point
  }
  return segments
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
