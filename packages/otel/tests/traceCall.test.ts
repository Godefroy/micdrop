import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  type LogEntry,
  Logger,
  MicdropServer,
  STT,
  TTS,
} from '@micdrop/server'
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  ReadableSpan,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base'
import { traceCall } from '../src'
import { FakeTransport, waitFor } from '../../server/tests/helpers'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

class SlowSTT extends STT {
  transcribe(audioStream: Readable) {
    audioStream.on('data', () => {})
    audioStream.on('end', () => {
      setTimeout(() => this.emit('Transcript', 'What time is it?'), 20)
    })
  }
}

class SlowAgent extends Agent {
  constructor() {
    super({ systemPrompt: 'Be brief' })
  }

  protected async generateAnswer(stream: PassThrough) {
    await sleep(30)
    stream.write('Noon')
    this.reportUsage({ model: 'test-model', inputTokens: 20, outputTokens: 2 })
    this.addAssistantMessage('Noon')
  }
}

class SlowTTS extends TTS {
  speak(textStream: Readable) {
    textStream.on('data', () => {})
    textStream.once('data', async () => {
      await sleep(10)
      this.emit('Audio', Buffer.alloc(3200))
    })
  }

  cancel() {}
}

function setup(logger?: Logger) {
  const exporter = new InMemorySpanExporter()
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  })
  const tracer = provider.getTracer('test')
  const transport = new FakeTransport()
  const server = new MicdropServer(transport, {
    stt: new SlowSTT(),
    agent: new SlowAgent(),
    tts: new SlowTTS(),
    logger,
  })
  const spans = () => exporter.getFinishedSpans()
  const named = (name: string) => spans().filter((span) => span.name === name)
  return { tracer, transport, server, spans, named }
}

function speak(transport: FakeTransport) {
  transport.command('StartSpeaking')
  transport.emit('Audio', Buffer.alloc(3200))
  transport.command('StopSpeaking')
}

function parentOf(span: ReadableSpan) {
  return span.parentSpanContext?.spanId
}

describe('traceCall', () => {
  it('nests the steps of each turn under the call', async () => {
    const { tracer, transport, server, named } = setup()
    traceCall(server, { tracer, attributes: { 'user.id': 'u1' } })

    speak(transport)
    await waitFor(() => named('micdrop.turn').length === 1, 'the turn span')
    transport.close()

    const [call] = named('micdrop.call')
    const [turn] = named('micdrop.turn')
    const [stt] = named('micdrop.stt')
    const [llm] = named('chat test-model')
    const [tts] = named('micdrop.tts')
    assert.ok(call && turn && stt && llm && tts, 'every span was recorded')

    const callId = call.spanContext().spanId
    const turnId = turn.spanContext().spanId
    assert.equal(parentOf(turn), callId)
    for (const span of [stt, llm, tts]) assert.equal(parentOf(span), turnId)

    assert.equal(call.attributes['user.id'], 'u1')
    assert.equal(call.attributes['micdrop.stt.provider'], 'SlowSTT')
    assert.equal(call.attributes['micdrop.call.turns'], 1)
    assert.equal(call.attributes['gen_ai.usage.input_tokens'], 20)

    assert.equal(turn.attributes['micdrop.turn.interrupted'], false)
    assert.ok((turn.attributes['micdrop.latency.total_ms'] as number) >= 50)
    assert.equal(llm.attributes['gen_ai.request.model'], 'test-model')
    assert.equal(llm.attributes['gen_ai.usage.output_tokens'], 2)
    assert.ok((llm.attributes['micdrop.latency_ms'] as number) >= 25)
    assert.equal(llm.events[0]?.name, 'first_token')
    assert.equal(tts.attributes['micdrop.tts.characters'], 4)
    assert.equal(
      llm.attributes['gen_ai.input.messages'],
      undefined,
      'no content unless asked'
    )
  })

  it('records the messages of each answer when asked to', async () => {
    const { tracer, transport, server, named } = setup()
    traceCall(server, { tracer, recordContent: true })

    speak(transport)
    await waitFor(() => named('micdrop.turn').length === 1, 'the turn span')
    transport.close()

    const [llm] = named('chat test-model')
    assert.deepEqual(
      JSON.parse(llm.attributes['gen_ai.input.messages'] as string),
      [
        { role: 'system', parts: [{ type: 'text', content: 'Be brief' }] },
        {
          role: 'user',
          parts: [{ type: 'text', content: 'What time is it?' }],
        },
      ]
    )
    assert.deepEqual(
      JSON.parse(llm.attributes['gen_ai.output.messages'] as string),
      [{ role: 'assistant', parts: [{ type: 'text', content: 'Noon' }] }]
    )
  })

  it('refuses a call that is already over', () => {
    const { tracer, transport, server } = setup()
    transport.close()
    assert.throws(() => traceCall(server, { tracer }), /already over/)
  })

  it('adds the ids of the call span to the log lines of the call', () => {
    const entries: LogEntry[] = []
    const logger = new Logger({
      level: 'trace',
      output: (entry) => entries.push(entry),
    })
    const { tracer, server } = setup(logger)
    const span = traceCall(server, { tracer })
    server.agent.logger.info('Inside the call')
    const entry = entries.at(-1)!
    assert.equal(entry.fields.component, 'agent')
    assert.equal(entry.fields.trace_id, span.spanContext().traceId)
    assert.equal(entry.fields.span_id, span.spanContext().spanId)
    assert.equal(entry.fields.trace_flags, '01')
    server.close()
  })

  it('leaves the log lines alone when told to', () => {
    const { tracer, server } = setup()
    traceCall(server, { tracer, correlateLogs: false })
    assert.equal(server.logger.fields.trace_id, undefined)
    server.close()
  })
})
