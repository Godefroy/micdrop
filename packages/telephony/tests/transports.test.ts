import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { after, afterEach, before, describe, it } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import { MicdropServer, MockAgent, waitForParams } from '@micdrop/server'
import { floatToPcm16, VolumeVAD } from '@micdrop/core'
import {
  PlivoTransport,
  TelephonyTransport,
  TelnyxTransport,
  TwilioTransport,
  VonageTransport,
} from '../src'
import { CountingSTT, ToneTTS, waitFor } from '../../server/tests/helpers'
import { silence, sine } from '../../core/tests/fakes'
import {
  FakePlivo,
  FakeProvider,
  FakeTelnyx,
  FakeTwilio,
  FakeVonage,
} from './providers'

/** Speech and silence at the rate of a line, as PCM16 */
function line(seconds: number, loud: boolean, sampleRate: number): Buffer {
  const samples = loud
    ? sine(seconds, { amplitude: 0.4, sampleRate })
    : silence(seconds, sampleRate)
  const pcm = floatToPcm16(samples)
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
}

interface Case {
  name: string
  provider: () => FakeProvider
  transport: (socket: WebSocket) => TelephonyTransport
  call: { callId: string; streamId?: string; from?: string }
  hangUpUrl?: string
}

const cases: Case[] = [
  {
    name: 'Twilio',
    provider: () => new FakeTwilio(),
    transport: (socket) => new TwilioTransport(socket),
    call: { callId: 'CA1', streamId: 'MZ1' },
  },
  {
    name: 'Vonage',
    provider: () => new FakeVonage(),
    transport: (socket) => new VonageTransport(socket),
    call: { callId: 'uuid-1', from: '447700900000' },
  },
  {
    name: 'Telnyx',
    provider: () => new FakeTelnyx(),
    transport: (socket) => new TelnyxTransport(socket, { apiKey: 'KEY' }),
    call: { callId: 'v2:call-1', streamId: 'stream-1', from: '+13122010094' },
    hangUpUrl: 'https://api.telnyx.com/v2/calls/v2%3Acall-1/actions/hangup',
  },
  {
    name: 'Telnyx in A-law',
    provider: () => new FakeTelnyx('PCMA'),
    transport: (socket) => new TelnyxTransport(socket, { codec: 'PCMA' }),
    call: { callId: 'v2:call-1', streamId: 'stream-1' },
  },
  {
    name: 'Plivo',
    provider: () => new FakePlivo(),
    transport: (socket) =>
      new PlivoTransport(socket, { authId: 'MA1', authToken: 'TOKEN' }),
    call: { callId: 'call-1', streamId: 'stream-1' },
    hangUpUrl: 'https://api.plivo.com/v1/Account/MA1/Call/call-1/',
  },
]

for (const testCase of cases) {
  describe(`a phone call through ${testCase.name}`, () => {
    let wss: WebSocketServer
    let url: string
    let provider: FakeProvider
    let transport: TelephonyTransport
    let server: MicdropServer
    let stt: CountingSTT
    let params: any
    let digits: string[] = []
    const fetched: { url: string; method?: string }[] = []
    const realFetch = globalThis.fetch

    before(async () => {
      globalThis.fetch = (async (input: any, init?: any) => {
        fetched.push({ url: String(input), method: init?.method })
        return new Response('{}', { status: 200 })
      }) as typeof fetch

      wss = new WebSocketServer({ port: 0 })
      await new Promise((resolve) => wss.once('listening', resolve))
      url = `ws://localhost:${(wss.address() as AddressInfo).port}`
      wss.on('connection', async (socket) => {
        transport = testCase.transport(socket)
        transport.on('Dtmf', (digit) => digits.push(digit))
        params = await waitForParams(transport, (value) => value)
        stt = new CountingSTT()
        server = new MicdropServer(transport, {
          firstMessage: 'Hello, thanks for calling, how can I help?',
          agent: new MockAgent(),
          // The helpers are built on the sources of the server, this test on
          // its package: the same classes to the runtime, not to the compiler
          stt: stt as any,
          tts: new ToneTTS(24000) as any,
          turns: { vad: new VolumeVAD() },
        })
      })

      provider = testCase.provider()
      await provider.connect(url, { customer: '42' })
      await waitFor(() => !!server, 'the server')
    })

    after(() => {
      globalThis.fetch = realFetch
      wss.close()
    })

    afterEach(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    it('hands over the parameters and the call', () => {
      assert.deepEqual(params, { customer: '42' })
      for (const [key, value] of Object.entries(testCase.call)) {
        assert.equal(transport.call[key as keyof typeof transport.call], value)
      }
    })

    it('plays the greeting on the line, in its format and rate', async () => {
      await waitFor(() => provider.played.length > 0, 'the greeting')
      // 9 words at 100 ms each, brought from 24 kHz to the rate of the line
      await waitFor(
        () => provider.allPlayed.length >= 0.85 * 0.9 * provider.lineRate * 2,
        'the whole greeting'
      )
      const played = provider.allPlayed
      let peak = 0
      for (let i = 0; i < played.length; i += 2) {
        peak = Math.max(peak, Math.abs(played.readInt16LE(i)))
      }
      // A tone at 0.3 of full scale, through the codec and the resampler
      assert.ok(peak > 8000 && peak < 12000, `peak at ${peak}`)
    })

    it('hears the caller and answers', async () => {
      const before = provider.played.length
      await provider.speak(line(0.3, false, provider.lineRate))
      await provider.speak(line(1, true, provider.lineRate))
      await provider.speak(line(1.2, false, provider.lineRate))

      await waitFor(() => stt.bytes.length === 1, 'the transcript')
      // About a second and a half of speech at 16 kHz, and no silence before
      assert.ok(stt.bytes[0] > 32000 && stt.bytes[0] < 80000, `${stt.bytes[0]} bytes`)
      await waitFor(
        () =>
          server.conversation.map((item) => item.role).join() ===
          'system,assistant,user,assistant',
        'the answer in the conversation'
      )
      await waitFor(() => provider.played.length > before, 'the answer on the line')
    })

    it('drops the audio on the line when the caller speaks over it', async () => {
      server.speak('A very long sentence that the caller will surely cut off before its end')
      await waitFor(() => provider.played.length > 0, 'the sentence')
      const clears = provider.clears
      await provider.speak(line(0.8, true, provider.lineRate))
      await waitFor(() => provider.clears > clears, 'a clear')
      await provider.speak(line(1.2, false, provider.lineRate))
    })

    it('hears the keypad', async () => {
      provider.pressKey('7')
      await waitFor(() => digits.length === 1, 'the digit')
      assert.deepEqual(digits, ['7'])
    })

    it('hangs up once the goodbye has been played', async () => {
      server.speak('Goodbye')
      ;(server.config!.agent as MockAgent).emit('EndCall')
      await waitFor(() => provider.marks.length > 0, 'a playback mark', 5000)
      await waitFor(() => provider.closed !== undefined, 'the hang up', 5000)
      assert.equal(provider.closed, 1000)
      if (testCase.hangUpUrl) {
        await waitFor(() => fetched.length > 0, 'the API hang up')
        assert.equal(fetched[0].url, testCase.hangUpUrl)
      }
    })
  })
}

describe('audio sent before the stream starts', () => {
  it('waits for the stream, then goes out with its identifier', async () => {
    const wss = new WebSocketServer({ port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    const url = `ws://localhost:${(wss.address() as AddressInfo).port}`
    let transport: TwilioTransport | undefined
    wss.on('connection', (socket) => {
      transport = new TwilioTransport(socket)
      // The server speaks before Twilio has sent its start message
      transport.sendAudio(line(0.1, true, 8000), 8000)
    })

    const provider = new FakeTwilio()
    const socket = new WebSocket(url)
    socket.on('message', (data) => provider.received.push(JSON.parse(data.toString())))
    await new Promise((resolve) => socket.once('open', resolve))
    await waitFor(() => !!transport, 'the transport')
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(provider.received.length, 0, 'nothing before the start')

    ;(provider as any).socket = socket
    ;(provider as any).start({})
    await waitFor(() => provider.received.length > 0, 'the audio')
    assert.equal((provider.received[0] as any).streamSid, 'MZ1')
    socket.close()
    wss.close()
  })
})
