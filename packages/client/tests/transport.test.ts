import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { after, afterEach, before, describe, it } from 'node:test'
import { WebSocketServer } from 'ws'
import {
  forwardMetrics,
  MicdropServer,
  MicdropServerMessage as ServerMessage,
  MicdropTurnMetrics,
  MicdropTransport,
  MockAgent,
  SentenceTTS,
  STT,
} from '@micdrop/server'
import { floatToPcm16, VolumeVAD } from '@micdrop/core'
import { Mic, Speaker } from '../src/audio'
import { MicdropClient } from '../src/client'
import {
  MicdropClientMessage,
  MicdropClientTransport,
  MicdropServerMessage,
} from '../src/transport'
import { FakeMicDriver, FakeSpeakerDriver, silence, sine } from './fakes'

/** Transcribes how much audio the server got for each turn */
class CountingSTT extends STT {
  public bytes: number[] = []
  public received = 0

  transcribe(audioStream: Readable) {
    let bytes = 0
    audioStream.on('data', (chunk: Buffer) => (bytes += chunk.byteLength))
    audioStream.on('end', () => {
      this.bytes.push(bytes)
      this.emit('Transcript', `${bytes} bytes of speech`)
    })
  }
}

/** Speaks a tone, long enough to be interrupted */
class ToneTTS extends SentenceTTS {
  protected async synthesize() {
    const pcm = floatToPcm16(sine(2, { amplitude: 0.3, frequency: 440 }))
    return Buffer.from(pcm.buffer)
  }
}

async function waitFor(
  check: () => boolean,
  message: string,
  timeout = 5000
): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeout) {
      throw new Error(`Timed out waiting for ${message}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('a call where the server detects the turns', () => {
  let wss: WebSocketServer
  let url: string
  let mic: FakeMicDriver
  let speaker: FakeSpeakerDriver
  let client: MicdropClient
  let stt: CountingSTT
  let audioBytes = 0
  const metrics: MicdropTurnMetrics[] = []

  before(async () => {
    wss = new WebSocketServer({ port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    url = `ws://localhost:${(wss.address() as AddressInfo).port}`
    wss.on('connection', (socket) => {
      socket.on('message', (data, isBinary) => {
        if (isBinary) audioBytes += (data as Buffer).byteLength
      })
      stt = new CountingSTT()
      const server = new MicdropServer(socket, {
        firstMessage: 'Hello there, how can I help you today?',
        agent: new MockAgent(),
        stt,
        tts: new ToneTTS(),
        vad: new VolumeVAD(),
      })
      forwardMetrics(server)
    })

    mic = new FakeMicDriver()
    speaker = new FakeSpeakerDriver()
    Mic.setDriver(mic)
    Speaker.setDriver(speaker)
    client = new MicdropClient()
    client.on('Metrics', (turn) => metrics.push(turn))
  })

  after(async () => {
    await client.stop()
    wss.close()
  })

  async function speak(seconds: number, loud: boolean) {
    const frames = Math.round(seconds * 100)
    for (let i = 0; i < frames; i++) {
      mic.push(loud ? sine(0.01, { amplitude: 0.4 }) : silence(0.01), 16000)
      if (i % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('hears from the server that it finds the turns', async () => {
    await client.start({ url })
    await waitFor(() => client.isServerTurns, 'ServerTurns')
    assert.equal(client.micRecorder?.isStreaming, true)
  })

  it('streams the microphone, silences included', async () => {
    const before = audioBytes
    await speak(0.5, false)
    // Half a second of silence is five chunks of 3200 bytes
    await waitFor(() => audioBytes - before >= 16000, 'the silence to stream')
    assert.equal(client.isUserSpeaking, false)
  })

  it('follows the server when the user speaks over the assistant', async () => {
    await waitFor(() => client.isAssistantSpeaking, 'the greeting to play')
    const stops = speaker.stopAudioCalls
    await speak(1, true)
    await waitFor(() => client.isUserSpeaking, 'UserStartSpeaking')
    assert.ok(speaker.stopAudioCalls > stops, 'the assistant was cut off')
    assert.equal(client.activity, 'userSpeaking')
  })

  it('waits for the answer once the server closes the turn', async () => {
    await speak(1.5, false)
    await waitFor(() => !client.isUserSpeaking, 'UserStopSpeaking')
    await waitFor(() => client.conversation.length >= 3, 'the answer')
    assert.deepEqual(
      client.conversation.map((item) => item.role),
      ['assistant', 'user', 'assistant']
    )
    assert.ok(stt.bytes[0] >= 32000, `${stt.bytes[0]} bytes of speech`)
  })

  it('receives the metrics of the greeting the user spoke over', async () => {
    await waitFor(() => metrics.length >= 1, 'the metrics of the greeting')
    assert.equal(metrics[0].trigger, 'assistant')
    assert.equal(metrics[0].interrupted, true)
    assert.ok(metrics[0].usage.outputAudioSeconds > 0)
    assert.ok(client.isServerTurns, 'still in server turns')
  })

  it('streams nothing while muted', async () => {
    client.mute()
    await new Promise((resolve) => setTimeout(resolve, 50))
    const before = audioBytes
    await speak(0.5, true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(audioBytes, before)
    client.unmute()
  })
})

describe('a client told that the server finds the turns', () => {
  let wss: WebSocketServer
  let url: string
  let client: MicdropClient
  let serverVad = true

  before(async () => {
    wss = new WebSocketServer({ port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    url = `ws://localhost:${(wss.address() as AddressInfo).port}`
    wss.on('connection', (socket) => {
      new MicdropServer(socket, {
        firstMessage: 'Hello there',
        agent: new MockAgent(),
        stt: new CountingSTT(),
        tts: new ToneTTS(),
        ...(serverVad ? { vad: new VolumeVAD() } : {}),
      })
    })
    Mic.setDriver(new FakeMicDriver())
    Speaker.setDriver(new FakeSpeakerDriver())
  })

  afterEach(() => client.stop())
  after(() => wss.close())

  it('streams from the start, and never runs its VAD', async () => {
    serverVad = true
    client = new MicdropClient()
    const vad = new VolumeVAD()
    await client.start({ url, vad, serverTurns: true })
    assert.equal(client.micRecorder?.isStreaming, true)
    assert.equal(vad.isStarted, false)
    await waitFor(() => client.isServerTurns, 'ServerTurns')
    await waitFor(() => client.isAssistantSpeaking, 'the greeting')
    assert.equal(vad.isStarted, false)
  })

  it('finds the turns itself when the server leaves them to it', async () => {
    serverVad = false
    client = new MicdropClient()
    const vad = new VolumeVAD()
    await client.start({ url, vad, serverTurns: true })
    await waitFor(() => vad.isStarted, 'the VAD to start')
    assert.equal(client.isServerTurns, false)
    assert.equal(client.micRecorder?.isStreaming, false)
  })
})

/**
 * Connects a client to a server in memory, through both transport classes,
 * which proves the client depends on nothing but its transport
 */
class MemoryClientTransport extends MicdropClientTransport {
  public serverSide = new MemoryServerTransport(this)
  private open = false

  get isOpen() {
    return this.open
  }

  get isConnecting() {
    return false
  }

  connect(params?: Record<string, any>) {
    this.open = true
    queueMicrotask(() => {
      this.emit('Open')
      if (params) this.serverSide.setParams(params)
    })
  }

  send(message: MicdropClientMessage) {
    this.serverSide.emit('Command', message)
  }

  sendAudio(pcm: Int16Array) {
    this.serverSide.emit('Audio', Buffer.from(pcm.buffer.slice(0)))
  }

  close() {
    if (!this.open) return
    this.open = false
    this.serverSide.emit('Close', 1005, undefined)
  }
}

class MemoryServerTransport extends MicdropTransport {
  readonly clientTurns = true

  constructor(private client: MemoryClientTransport) {
    super()
  }

  get isOpen() {
    return this.client.isOpen
  }

  send(message: ServerMessage) {
    this.client.emit('Message', message as MicdropServerMessage)
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    const pcm = new Int16Array(audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength))
    this.client.emit('Audio', pcm, sampleRate)
  }

  close(code?: number, reason?: string) {
    this.client.emit('Close', { code, reason })
  }

  setParams(params: any) {
    this.receiveParams(params)
  }
}

describe('a client on a transport of its own', () => {
  let client: MicdropClient

  afterEach(() => client?.stop())

  it('carries the call, parameters and voice included', async () => {
    const mic = new FakeMicDriver()
    const speaker = new FakeSpeakerDriver()
    Mic.setDriver(mic)
    Speaker.setDriver(speaker)

    let params: any
    let server: MicdropServer | undefined
    client = new MicdropClient()
    await client.start({
      params: { lang: 'fr' },
      transport: () => {
        const transport = new MemoryClientTransport()
        transport.serverSide.on('Params', (value) => (params = value))
        server = new MicdropServer(transport.serverSide, {
          firstMessage: 'Bonjour',
          agent: new MockAgent(),
          stt: new CountingSTT(),
          tts: new ToneTTS(),
        })
        return transport
      },
    })

    await waitFor(() => client.status === 'started', 'the call to start')
    await waitFor(() => speaker.played.length > 0, 'the greeting to play')
    assert.deepEqual(params, { lang: 'fr' })
    assert.equal(client.conversation[0].role, 'assistant')

    await client.stop()
    await waitFor(() => server?.transport === null, 'the server to see the end')
  })
})
