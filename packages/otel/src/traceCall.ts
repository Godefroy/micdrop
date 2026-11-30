import type {
  MicdropCallSummary,
  MicdropConversation,
  MicdropServer,
  MicdropTurnContent,
  MicdropTurnMetrics,
  MicdropUsage,
} from '@micdrop/server'
import {
  Attributes,
  context as otelContext,
  Context,
  Span,
  trace,
  Tracer,
} from '@opentelemetry/api'

const TRACER_NAME = '@micdrop/otel'

export interface TraceCallOptions {
  /**
   * Tracer that creates the spans. Leaving it out takes the one of the
   * global tracer provider, which an OpenTelemetry SDK registers.
   */
  tracer?: Tracer

  /**
   * Context the call span is created in, to nest it under the span of the
   * request that opened the call. The active context by default.
   */
  context?: Context

  /** Name of the call span, `micdrop.call` by default */
  name?: string

  /** Attributes added to the call span, the id of the user for instance */
  attributes?: Attributes

  /**
   * Adds the ids of the call span to every log line of the call, as
   * `trace_id`, `span_id` and `trace_flags`, so a log backend links each line
   * to its trace. On by default.
   */
  correlateLogs?: boolean

  /**
   * Records what was said: the messages sent to the model and its answer, on
   * each answer span. Off by default, since transcripts are personal data
   * that a tracing backend is seldom cleared to hold.
   */
  recordContent?: boolean
}

/**
 * Traces a call with OpenTelemetry: a span for the call, one for each turn
 * under it, and under each turn one for the transcription, the answer and
 * the voice, carrying their latency and usage.
 *
 * It reads the `Metrics` and `End` events of the server, so a call pays for
 * nothing more than the spans. Call it right after creating the server.
 * @param server - The call to trace
 * @param options - Tracer, parent context and what to record
 * @returns The call span, open until the call ends, to add attributes to
 * @throws When the call is already over
 */
export function traceCall(
  server: MicdropServer,
  options: TraceCallOptions = {}
): Span {
  if (!server.transport || !server.config) {
    throw new Error('traceCall: the call is already over')
  }
  const tracer = options.tracer ?? trace.getTracer(TRACER_NAME)
  const config = server.config
  const isRealtime = !!config.realtime

  const callSpan = tracer.startSpan(
    options.name ?? 'micdrop.call',
    {
      attributes: {
        ...providerAttributes(config),
        ...options.attributes,
      },
    },
    options.context ?? otelContext.active()
  )
  const callContext = trace.setSpan(
    options.context ?? otelContext.active(),
    callSpan
  )

  if (options.correlateLogs !== false) correlateLogs(server, callSpan)

  const onMetrics = (
    turn: MicdropTurnMetrics,
    content?: MicdropTurnContent
  ) => {
    traceTurn(tracer, callContext, turn, {
      isRealtime,
      content: options.recordContent
        ? (content ?? legacyContent(turn, server.conversation))
        : undefined,
    })
  }

  const onEnd = ({ metrics }: MicdropCallSummary) => {
    server.off('Metrics', onMetrics)
    server.off('End', onEnd)
    const { latency } = metrics
    callSpan.setAttributes({
      'micdrop.call.duration_ms': metrics.duration,
      'micdrop.call.turns': metrics.turns,
      'micdrop.call.interruptions': metrics.interruptions,
      ...usageAttributes(metrics.usage),
      ...(latency.total
        ? {
            'micdrop.latency.total.average_ms': latency.total.average,
            'micdrop.latency.total.median_ms': latency.total.median,
            'micdrop.latency.total.p95_ms': latency.total.p95,
            'micdrop.latency.total.max_ms': latency.total.max,
          }
        : {}),
      ...(latency.stt
        ? { 'micdrop.latency.stt.average_ms': latency.stt.average }
        : {}),
      ...(latency.llm
        ? { 'micdrop.latency.llm.average_ms': latency.llm.average }
        : {}),
      ...(latency.tts
        ? { 'micdrop.latency.tts.average_ms': latency.tts.average }
        : {}),
    })
    callSpan.end()
  }

  server.on('Metrics', onMetrics)
  server.on('End', onEnd)
  return callSpan
}

/**
 * Ties the log lines of the call to its span. The components log through
 * children of the call logger, which pick up the fields added to it.
 */
function correlateLogs(server: MicdropServer, span: Span) {
  const logger = server.logger as
    { addFields?: (fields: Record<string, unknown>) => void } | undefined
  // A server older than the call loggers has nothing to add them to
  if (typeof logger?.addFields !== 'function') return
  const { traceId, spanId, traceFlags } = span.spanContext()
  logger.addFields({
    trace_id: traceId,
    span_id: spanId,
    trace_flags: `0${traceFlags.toString(16)}`.slice(-2),
  })
}

interface TurnTraceOptions {
  isRealtime: boolean
  /** What the agent read and wrote for the answer, when it is recorded */
  content?: MicdropTurnContent
}

/** Creates the span of a turn and of its steps, once the turn is over */
function traceTurn(
  tracer: Tracer,
  parent: Context,
  turn: MicdropTurnMetrics,
  options: TurnTraceOptions
) {
  const { timestamps: t, latency, usage } = turn
  const turnSpan = tracer.startSpan(
    'micdrop.turn',
    {
      startTime: t.start,
      attributes: {
        'micdrop.turn.index': turn.index,
        'micdrop.turn.trigger': turn.trigger,
        'micdrop.turn.interrupted': turn.interrupted,
        ...latencyAttributes(turn),
        ...usageAttributes(usage),
        ...(turn.model ? { 'gen_ai.response.model': turn.model } : {}),
      },
    },
    parent
  )
  const context = trace.setSpan(parent, turnSpan)
  const child = (
    name: string,
    start: number,
    end: number,
    attributes: Attributes
  ) => {
    tracer
      .startSpan(name, { startTime: start, attributes }, context)
      .end(Math.max(start, end))
  }

  // What the user said, until its transcript was ready
  if (t.transcript !== undefined) {
    child('micdrop.stt', t.userStart ?? t.start, t.transcript, {
      'micdrop.stt.audio_seconds': usage.inputAudioSeconds,
      ...(latency.stt !== undefined
        ? { 'micdrop.latency_ms': latency.stt }
        : {}),
    })
  }

  // The answer of a realtime model, heard and spoken by the same model
  if (options.isRealtime && t.answerStart !== undefined) {
    child('micdrop.realtime', t.answerStart, t.lastAudio ?? t.end, {
      ...(turn.model ? { 'gen_ai.request.model': turn.model } : {}),
      ...tokenAttributes(usage),
      ...(latency.total !== undefined
        ? { 'micdrop.latency_ms': latency.total }
        : {}),
    })
  }

  // The answer of the agent, until its text was written
  if (
    !options.isRealtime &&
    t.answerStart !== undefined &&
    (latency.llm !== undefined || turn.contextLength !== undefined)
  ) {
    const span = tracer.startSpan(
      turn.model ? `chat ${turn.model}` : 'chat',
      {
        startTime: t.answerStart,
        attributes: {
          'gen_ai.operation.name': 'chat',
          ...(turn.model ? { 'gen_ai.request.model': turn.model } : {}),
          ...tokenAttributes(usage),
          ...(latency.llm !== undefined
            ? { 'micdrop.latency_ms': latency.llm }
            : {}),
          ...contentAttributes(options.content),
        },
      },
      context
    )
    if (t.firstToken !== undefined) span.addEvent('first_token', t.firstToken)
    span.end(Math.max(t.answerStart, t.answerEnd ?? t.firstToken ?? t.end))
  }

  // The voice, from the first text it was given to its last chunk
  if (
    !options.isRealtime &&
    t.firstAudio !== undefined &&
    (t.firstToken ?? t.answerStart) !== undefined
  ) {
    child(
      'micdrop.tts',
      (t.firstToken ?? t.answerStart)!,
      t.lastAudio ?? t.end,
      {
        'micdrop.tts.characters': usage.ttsCharacters,
        'micdrop.tts.audio_seconds': usage.outputAudioSeconds,
        ...(latency.tts !== undefined
          ? { 'micdrop.latency_ms': latency.tts }
          : {}),
      }
    )
  }

  turnSpan.end(t.end)
}

/** Names of the classes of the call, which say what provider runs each step */
function providerAttributes(config: NonNullable<MicdropServer['config']>) {
  const attributes: Attributes = {}
  const name = (component: object | undefined) => component?.constructor?.name
  if (config.realtime) {
    attributes['micdrop.realtime.provider'] = name(config.realtime)
  } else {
    if (config.stt) attributes['micdrop.stt.provider'] = name(config.stt)
    if (config.agent) attributes['micdrop.agent.provider'] = name(config.agent)
    if (config.tts) attributes['micdrop.tts.provider'] = name(config.tts)
  }
  return attributes
}

function latencyAttributes(turn: MicdropTurnMetrics): Attributes {
  const attributes: Attributes = {}
  for (const [step, value] of Object.entries(turn.latency)) {
    if (value !== undefined) attributes[`micdrop.latency.${step}_ms`] = value
  }
  return attributes
}

function tokenAttributes(usage: MicdropUsage): Attributes {
  return {
    ...(usage.inputTokens !== undefined
      ? { 'gen_ai.usage.input_tokens': usage.inputTokens }
      : {}),
    ...(usage.outputTokens !== undefined
      ? { 'gen_ai.usage.output_tokens': usage.outputTokens }
      : {}),
    ...(usage.cachedInputTokens !== undefined
      ? { 'gen_ai.usage.cache_read.input_tokens': usage.cachedInputTokens }
      : {}),
  }
}

function usageAttributes(usage: MicdropUsage): Attributes {
  return {
    'micdrop.usage.input_audio_seconds': usage.inputAudioSeconds,
    'micdrop.usage.output_audio_seconds': usage.outputAudioSeconds,
    'micdrop.usage.tts_characters': usage.ttsCharacters,
    ...tokenAttributes(usage),
  }
}

/**
 * What the model read and wrote for the answer, in the JSON the GenAI
 * conventions of OpenTelemetry give `gen_ai.input.messages` and
 * `gen_ai.output.messages`
 */
function contentAttributes(
  content: MicdropTurnContent | undefined
): Attributes {
  if (!content) return {}
  return {
    'gen_ai.input.messages': JSON.stringify(content.input.map(toGenAiMessage)),
    'gen_ai.output.messages': JSON.stringify(
      content.output.map(toGenAiMessage)
    ),
  }
}

/**
 * The content of a turn on a server that does not report it with the
 * metrics, read from the conversation of the call. It holds as long as no
 * handoff changed the conversation since the answer.
 */
function legacyContent(
  turn: MicdropTurnMetrics,
  conversation: MicdropConversation
): MicdropTurnContent | undefined {
  if (turn.contextLength === undefined) return undefined
  return {
    input: conversation.slice(0, turn.contextLength),
    output: conversation
      .slice(turn.contextLength)
      .filter((item) => item.role !== 'user' && item.role !== 'system'),
  }
}

function toGenAiMessage(item: MicdropConversation[number]) {
  switch (item.role) {
    case 'tool_call':
      return {
        role: 'assistant',
        parts: [
          {
            type: 'tool_call',
            id: item.toolCallId,
            name: item.toolName,
            arguments: item.parameters,
          },
        ],
      }
    case 'tool_result':
      return {
        role: 'tool',
        parts: [
          {
            type: 'tool_call_response',
            id: item.toolCallId,
            response: item.output,
          },
        ],
      }
    default:
      return {
        role: item.role,
        parts: [{ type: 'text', content: item.content }],
      }
  }
}
