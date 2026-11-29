import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  decodeServerMessage,
  encodeServerMessage,
  FallbackAgent,
  forwardMetrics,
  latencyStats,
  MicdropCallSummary,
  MicdropServer,
  MicdropTurnMetrics,
  Realtime,
  STT,
  TTS,
} from '../src/index'
import { FakeTransport, waitFor } from './helpers'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Transcribes after a delay, once the turn of the user is over */
class SlowSTT extends STT {
  constructor(private delay: number) {
    super()
  }

  transcribe(audioStream: Readable) {
    let heard = false
    audioStream.on('data', () => (heard = true))
    audioStream.on('end', () => {
      if (!heard) return
      setTimeout(() => this.emit('Transcript', 'How are you?'), this.delay)
    })
  }
}

/** Thinks before its first word, and reports what it consumed */
class SlowAgent extends Agent {
  constructor(
    private delay: number,
    private words = ['Very', ' well']
  ) {
    super({ systemPrompt: 'Be brief' })
  }

  protected async generateAnswer(stream: PassThrough, signal: AbortSignal) {
    await sleep(this.delay)
    if (signal.aborted) return
    for (const word of this.words) stream.write(word)
    this.reportUsage({ model: 'test-model', inputTokens: 12, outputTokens: 3 })
    this.addAssistantMessage(this.words.join(''))
  }
}

/** Speaks any text after a delay, as one chunk lasting `seconds` at 16 kHz */
class SlowTTS extends TTS {
  private generation = 0

  constructor(
    private delay: number,
    private seconds = 0.1
  ) {
    super()
  }

  speak(textStream: Readable) {
    const generation = ++this.generation
    textStream.on('data', () => {})
    textStream.once('data', async () => {
      await sleep(this.delay)
      if (generation !== this.generation) return
      this.emit('Audio', Buffer.alloc(Math.round(this.seconds * 32000)))
    })
  }

  cancel() {
    this.generation++
  }
}

function startCall(config: ConstructorParameters<typeof MicdropServer>[1]) {
  const transport = new FakeTransport()
  const server = new MicdropServer(transport, config)
  const turns: MicdropTurnMetrics[] = []
  server.on('Metrics', (metrics) => turns.push(metrics))
  return { transport, server, turns }
}

/** Plays a turn of the user carrying `chunks` of 100 ms of audio */
function speak(transport: FakeTransport, chunks = 3) {
  transport.command('StartSpeaking')
  for (let i = 0; i < chunks; i++) transport.emit('Audio', Buffer.alloc(3200))
  transport.command('StopSpeaking')
}

describe('Metrics of a cascade', () => {
  it('times each step of a turn and counts what it consumed', async () => {
    const { transport, turns } = startCall({
      stt: new SlowSTT(40),
      agent: new SlowAgent(60),
      tts: new SlowTTS(30),
    })

    speak(transport)
    await waitFor(() => turns.length === 1, 'the metrics of the turn')
    const [turn] = turns

    assert.equal(turn.index, 1)
    assert.equal(turn.trigger, 'user')
    assert.equal(turn.interrupted, false)
    assert.equal(turn.model, 'test-model')
    // The system prompt, then the question
    assert.equal(turn.contextLength, 2)

    const { stt, llm, tts, total } = turn.latency
    assert.ok(stt !== undefined && stt >= 35, `stt ${stt}`)
    assert.ok(llm !== undefined && llm >= 55, `llm ${llm}`)
    assert.ok(tts !== undefined && tts >= 25, `tts ${tts}`)
    assert.ok(total !== undefined && total >= stt + llm + tts, `total ${total}`)

    assert.deepEqual(turn.usage, {
      inputAudioSeconds: 0.3,
      outputAudioSeconds: 0.1,
      ttsCharacters: 'Very well'.length,
      inputTokens: 12,
      outputTokens: 3,
    })

    const { timestamps } = turn
    assert.ok(timestamps.userStart! <= timestamps.userStop!)
    assert.ok(timestamps.userStop! <= timestamps.transcript!)
    assert.ok(timestamps.transcript! <= timestamps.answerStart!)
    assert.ok(timestamps.answerStart! <= timestamps.firstToken!)
    assert.ok(timestamps.firstToken! <= timestamps.firstAudio!)
    assert.ok(timestamps.firstAudio! <= timestamps.end)
  })

  it('times the first message as a turn of the assistant', async () => {
    const { turns } = startCall({
      stt: new SlowSTT(0),
      agent: new SlowAgent(0),
      tts: new SlowTTS(30),
      firstMessage: 'Good morning',
    })

    await waitFor(() => turns.length === 1, 'the metrics of the first message')
    const [turn] = turns
    assert.equal(turn.trigger, 'assistant')
    assert.equal(turn.latency.llm, undefined, 'nothing was generated')
    assert.equal(turn.latency.total, undefined, 'nobody was waiting')
    assert.ok(turn.latency.tts! >= 25)
    assert.equal(turn.usage.ttsCharacters, 'Good morning'.length)
  })

  it('marks a turn the user spoke over as interrupted', async () => {
    const { transport, turns } = startCall({
      stt: new SlowSTT(0),
      agent: new SlowAgent(0),
      // Two seconds of voice, still playing when the user speaks again
      tts: new SlowTTS(0, 2),
    })

    speak(transport)
    await waitFor(
      () => transport.audio.length === 1,
      'the voice of the first answer'
    )
    speak(transport)

    await waitFor(() => turns.length === 1, 'the first turn')
    assert.equal(turns[0].interrupted, true)
    assert.equal(turns[0].usage.outputAudioSeconds, 2)
  })

  it('reports a dictation turn once transcribed', async () => {
    const { transport, turns } = startCall({ stt: new SlowSTT(20) })

    speak(transport)
    await waitFor(() => turns.length === 1, 'the metrics of the turn')
    const [turn] = turns
    assert.ok(turn.latency.stt! >= 15)
    assert.equal(turn.latency.llm, undefined)
    assert.equal(turn.latency.total, undefined)
    assert.equal(turn.interrupted, false)
  })

  it('leaves out a blip that carried no speech', async () => {
    const { transport, server, turns } = startCall({
      stt: new SlowSTT(0),
      agent: new SlowAgent(0),
    })
    let summary: MicdropCallSummary | undefined
    server.on('End', (value) => (summary = value))

    speak(transport, 0)
    await sleep(20)
    transport.close()

    assert.equal(turns.length, 0)
    assert.equal(summary?.metrics.turns, 0)
  })

  it('sums the call up when it ends, with the turn still open', async () => {
    const { transport, server, turns } = startCall({
      stt: new SlowSTT(0),
      agent: new SlowAgent(10),
      tts: new SlowTTS(0, 0.2),
    })
    const events: string[] = []
    server.on('Metrics', () => events.push('Metrics'))
    let summary: MicdropCallSummary | undefined
    server.on('End', (value) => {
      events.push('End')
      summary = value
    })

    speak(transport)
    await waitFor(() => turns.length === 1, 'the first turn')
    speak(transport, 2)
    await waitFor(() => transport.audio.length === 2, 'the second answer')
    transport.close()

    assert.deepEqual(events, ['Metrics', 'Metrics', 'End'])
    const metrics = summary!.metrics
    assert.equal(metrics.turns, 2)
    // The call ended while the second answer was still playing
    assert.equal(metrics.interruptions, 1)
    assert.equal(metrics.usage.inputAudioSeconds, 0.5)
    assert.equal(Math.round(metrics.usage.outputAudioSeconds * 10), 4)
    assert.equal(metrics.usage.inputTokens, 24)
    assert.equal(metrics.latency.total?.count, 2)
    assert.ok(metrics.duration >= 0)
    assert.equal(summary!.duration, Math.round(metrics.duration / 1000))
  })
})

describe('Usage of a fallback agent', () => {
  it('passes on what the agent answering consumed', async () => {
    const { transport, turns } = startCall({
      stt: new SlowSTT(0),
      agent: new FallbackAgent({ factories: [() => new SlowAgent(0)] }),
    })

    speak(transport)
    await waitFor(() => turns.length === 1, 'the metrics of the turn')
    assert.equal(turns[0].usage.inputTokens, 12)
    assert.equal(turns[0].model, 'test-model')
  })
})

/** A realtime model that answers each turn with one chunk of voice */
class FakeRealtime extends Realtime {
  constructor(private delay: number) {
    super({ systemPrompt: 'Be brief' })
  }

  protected appendAudio() {}
  protected openTurn() {}
  protected closeTurn() {
    setTimeout(() => {
      this.addUserTranscript('Hello')
      this.commitUserTranscript()
      this.emitAudio(Buffer.alloc(3200))
      this.addAnswerTranscript('Fine')
      this.reportUsage({ inputTokens: 100, outputTokens: 20 })
      this.endAnswer()
    }, this.delay)
  }
  protected clearTurn() {}
  protected generate() {}
  protected speakText() {}
  protected cancelAnswer() {}
  protected updateTools() {}
  protected injectMessage() {}
}

describe('Metrics of a realtime model', () => {
  it('times the silence before the voice', async () => {
    const { transport, turns } = startCall({ realtime: new FakeRealtime(40) })

    speak(transport)
    await waitFor(() => turns.length === 1, 'the metrics of the turn', 5000)
    const [turn] = turns
    assert.equal(turn.trigger, 'user')
    assert.ok(turn.latency.total! >= 35, `total ${turn.latency.total}`)
    assert.equal(turn.latency.stt, undefined)
    assert.equal(turn.usage.inputTokens, 100)
    assert.equal(turn.usage.outputAudioSeconds, 0.1)
  })
})

describe('Metrics sent to the client', () => {
  it('travels only once forwarded', async () => {
    const { transport, server, turns } = startCall({
      stt: new SlowSTT(0),
      agent: new SlowAgent(0),
    })

    speak(transport)
    await waitFor(() => turns.length === 1, 'the first turn')
    assert.equal(transport.count('Metrics'), 0)

    const stop = forwardMetrics(server)
    speak(transport)
    await waitFor(() => turns.length === 2, 'the second turn')
    assert.equal(transport.count('Metrics'), 1)

    stop()
    speak(transport)
    await waitFor(() => turns.length === 3, 'the third turn')
    assert.equal(transport.count('Metrics'), 1)
  })

  it('reads back what it writes', () => {
    const metrics: MicdropTurnMetrics = {
      index: 1,
      trigger: 'user',
      interrupted: false,
      timestamps: { start: 1, userStop: 2, firstAudio: 5, end: 9 },
      latency: { total: 3 },
      usage: { inputAudioSeconds: 1, outputAudioSeconds: 2, ttsCharacters: 3 },
    }
    const text = encodeServerMessage({ type: 'Metrics', metrics })
    assert.ok(text.startsWith('Metrics '))
    assert.deepEqual(decodeServerMessage(text), { type: 'Metrics', metrics })
  })
})

describe('latencyStats', () => {
  it('spreads the latencies of the turns', () => {
    assert.equal(latencyStats([]), undefined)
    assert.deepEqual(latencyStats([300, 100, 200, 1000]), {
      count: 4,
      average: 400,
      median: 200,
      p95: 1000,
      max: 1000,
    })
  })
})
