import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { after, before, describe, it } from 'node:test'
import { floatToPcm16 } from '@micdrop/core'
import { MicdropServer, MockAgent, SentenceTTS, STT } from '@micdrop/server'
import { WebSocket, WebSocketServer } from 'ws'
import { Mic, Speaker } from '../src/audio'
import { MicdropClient } from '../src/client'
import { FakeMicDriver, FakeSpeakerDriver, silence, sine } from './fakes'

/** Transcribes each turn once its audio ends */
class CountingSTT extends STT {
  transcribe(audioStream: Readable) {
    let bytes = 0
    audioStream.on('data', (chunk: Buffer) => (bytes += chunk.byteLength))
    audioStream.on('end', () => {
      if (bytes > 0) this.emit('Transcript', `${bytes} bytes of speech`)
    })
  }
}

/** Speaks each sentence as a long tone, one 100 ms chunk every 50 ms */
class SlowToneTTS extends SentenceTTS {
  protected async synthesize(_text: string, signal: AbortSignal) {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (signal.aborted) return undefined
      const pcm = floatToPcm16(sine(0.1, { amplitude: 0.5 }))
      if (!this.emitAudio(Buffer.from(pcm.buffer))) return undefined
    }
    return undefined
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

/**
 * The connection between the client and the server drops in the middle of a
 * call. The client comes back to a new server, the old one releases the call,
 * and the conversation goes on.
 */
describe('Scenario: the connection drops in the middle of a call', () => {
  let wss: WebSocketServer
  let url: string
  let mic: FakeMicDriver
  let speaker: FakeSpeakerDriver
  let client: MicdropClient
  const sockets: WebSocket[] = []
  const servers: MicdropServer[] = []
  const ended: MicdropServer[] = []

  before(async () => {
    wss = new WebSocketServer({ port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    url = `ws://localhost:${(wss.address() as AddressInfo).port}`
    wss.on('connection', (socket) => {
      sockets.push(socket)
      const server = new MicdropServer(socket, {
        agent: new MockAgent(),
        stt: new CountingSTT(),
        tts: new SlowToneTTS(),
      })
      servers.push(server)
      server.on('End', () => ended.push(server))
    })
    mic = new FakeMicDriver()
    speaker = new FakeSpeakerDriver()
    Mic.setDriver(mic)
    Speaker.setDriver(speaker)
    client = new MicdropClient()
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

  /** Waits for the client to settle and listen, with nothing pending */
  async function waitForListening(label: string) {
    await waitFor(
      () => client.status === 'started' && !client.isProcessing,
      label
    )
  }

  it('comes back to a new server when the line drops mid-answer', async () => {
    await client.start({ url, reconnect: { delayMs: 50 } })
    await waitForListening('the call to start')

    await speak(1, true)
    await speak(1, false)
    const played = speaker.played.length
    await waitFor(() => speaker.played.length > played, 'the answer to play')

    // The server side of the line drops while the answer is being spoken
    sockets[0].terminate()
    await waitFor(() => ended.length === 1, 'the first server to end')
    await waitFor(() => servers.length === 2, 'the client to come back')
    await waitForListening('the client to listen again')

    // The first server went quiet for good
    assert.equal(servers[0].transport, null)
  })

  it('answers the next turn on the new connection', async () => {
    speaker.setPlaying(false)
    const messages = client.conversation.length
    await speak(1, true)
    await speak(1, false)
    await waitFor(
      () =>
        client.conversation
          .slice(messages)
          .some((item) => item.role === 'assistant'),
      'the new server to answer'
    )
    assert.equal(servers[1].conversation.length >= 3, true)
  })

  it('listens again when the line drops while the user speaks', async () => {
    speaker.setPlaying(false)
    await waitForListening('the call to be idle')
    await speak(0.5, true)
    sockets[1].terminate()
    await speak(0.5, false)

    await waitFor(() => servers.length === 3, 'the client to come back')
    await waitForListening('the client to listen again')
    assert.equal(ended.length, 2)
  })
})
