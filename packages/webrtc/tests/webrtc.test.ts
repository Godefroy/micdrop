import assert from 'node:assert/strict'
import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { after, afterEach, before, describe, it } from 'node:test'
import OpusScript from 'opusscript'
import {
  MediaStreamTrack,
  RTCPeerConnection,
  RTCRtpCodecParameters,
  RtpHeader,
  RtpPacket,
} from 'werift'
import { Mic, MicdropClient, Speaker } from '@micdrop/client'
import { MicdropPipelineConfig, MicdropServer, MockAgent } from '@micdrop/server'
import { floatToPcm16, resample, VolumeVAD } from '@micdrop/core'
import { WebRtcClientTransport, WebRtcPlatform, WebRtcSpeaker } from '../src'
import { WebRtcTransport } from '../src/server'
import { CountingSTT, ToneTTS, waitFor } from '../../server/tests/helpers'
import { FakeMicDriver, FakeSpeakerDriver } from '../../client/tests/fakes'
import { silence, sine } from '../../core/tests/fakes'

const opusCodec = () =>
  new RTCRtpCodecParameters({
    mimeType: 'audio/opus',
    clockRate: 48000,
    channels: 2,
  })

/** A peer connection of the "browser", werift playing the part */
class BrowserPeer extends RTCPeerConnection {
  static last?: BrowserPeer
  constructor(config: any) {
    // No STUN server to reach, both peers run on this machine
    super({
      ...config,
      codecs: { audio: [opusCodec()] },
      iceUseDefaultStunServer: false,
    })
    BrowserPeer.last = this
  }
}

/**
 * The microphone of the "browser": a werift track fed with Opus at the pace a
 * real one sends, and the same audio pushed to the Micdrop microphone so the
 * client VAD hears what the server hears
 */
class BrowserMic {
  track = new MediaStreamTrack({ kind: 'audio' })
  private encoder = new OpusScript(48000, 1, OpusScript.Application.VOIP)
  private sequence = 0
  private timestamp = 0

  constructor(private driver: FakeMicDriver) {}

  /** Speaks for `seconds`, in real time, 20 ms at a time */
  async speak(seconds: number, loud: boolean) {
    const sdp = BrowserPeer.last?.localDescription?.sdp ?? ''
    const payloadType = Number(/a=rtpmap:(\d+) opus/i.exec(sdp)?.[1] ?? 111)
    const frames = Math.round(seconds * 50)
    for (let i = 0; i < frames; i++) {
      const samples = loud ? sine(0.02, { amplitude: 0.4 }) : silence(0.02)
      this.driver.push(samples, 16000)
      const pcm = floatToPcm16(resample(samples, 16000, 48000))
      const payload = this.encoder.encode(Buffer.from(pcm.buffer), 960)
      this.track.writeRtp(
        new RtpPacket(
          new RtpHeader({
            payloadType,
            sequenceNumber: this.sequence++ & 0xffff,
            timestamp: (this.timestamp += 960),
            ssrc: 42,
          }),
          payload
        )
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}

/** What the "browser" plays, decoded */
class BrowserPlayer {
  static last?: BrowserPlayer
  muted = false
  samples = 0
  audibleSamples = 0
  private decoder = new OpusScript(16000, 1, OpusScript.Application.VOIP)

  constructor(track: MediaStreamTrack) {
    BrowserPlayer.last = this
    track.onReceiveRtp.subscribe((rtp) => {
      const pcm = this.decoder.decode(rtp.payload)
      this.samples += pcm.length / 2
      if (this.muted) return
      for (let i = 0; i < pcm.length; i += 2) {
        if (Math.abs(pcm.readInt16LE(i)) > 2000) this.audibleSamples++
      }
    })
  }
}

describe('a call over WebRTC', () => {
  let http: Server
  let url: string
  let mic: BrowserMic
  let micDriver: FakeMicDriver
  let client: MicdropClient
  let server: MicdropServer | undefined
  let serverTransport: WebRtcTransport | undefined
  let stt: CountingSTT
  let serverAudioBytes = 0
  let config: Partial<MicdropPipelineConfig> = {}
  let refuse: number | undefined

  const platform: WebRtcPlatform = {
    RTCPeerConnection: BrowserPeer,
    getMicTrack: async () => ({ track: mic.track }),
    createPlayer: (track) => {
      const player = new BrowserPlayer(track)
      return { setMuted: (muted) => (player.muted = muted), destroy() {} }
    },
  }

  before(async () => {
    http = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      if (refuse) {
        res.writeHead(refuse).end('Nope')
        return
      }
      const transport = await WebRtcTransport.accept(JSON.parse(body), {
        peerConfig: { iceUseDefaultStunServer: false },
      })
      serverTransport = transport
      transport.on('Audio', (chunk) => (serverAudioBytes += chunk.length))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(transport.answer))
      stt = new CountingSTT()
      server = new MicdropServer(transport, {
        firstMessage: 'Hello there, I am listening to you now',
        agent: new MockAgent(),
        // The helpers are built on the sources of the server, this test on
        // its package: the same classes to the runtime, not to the compiler
        stt: stt as any,
        tts: new ToneTTS(24000) as any,
        ...config,
      })
    })
    await new Promise<void>((resolve) => http.listen(0, resolve))
    url = `http://localhost:${(http.address() as AddressInfo).port}/call`

    micDriver = new FakeMicDriver()
    Mic.setDriver(micDriver)
    Speaker.setDriver(new FakeSpeakerDriver())
    mic = new BrowserMic(micDriver)
  })

  after(() => http.close())

  afterEach(async () => {
    await client?.stop()
    await new Promise((resolve) => setTimeout(resolve, 50))
    server = undefined
    serverTransport = undefined
    config = {}
    refuse = undefined
  })

  /** Waits for the greeting to be over, speech over it would be its echo */
  async function waitForGreeting() {
    await waitFor(() => client.isAssistantSpeaking, 'the greeting', 5000)
    await waitFor(
      () => !client.isAssistantSpeaking,
      'the end of the greeting',
      8000
    )
  }

  async function call(params?: Record<string, any>) {
    client = new MicdropClient()
    await client.start({
      params,
      vad: new VolumeVAD(),
      transport: () => new WebRtcClientTransport({ url, platform }),
    })
    await waitFor(() => client.status === 'started', 'the call to start', 8000)
  }

  it('connects, and plays the greeting on the track', async () => {
    await call({ lang: 'fr' })
    assert.deepEqual(serverTransport?.params, { lang: 'fr' })
    assert.ok(
      Speaker.getDriver() instanceof WebRtcSpeaker,
      'the call speaks on its track'
    )

    await waitFor(() => client.isAssistantSpeaking, 'PlaybackStart', 5000)
    // Eight words of a tone, 100 ms each, at 16 kHz
    await waitFor(
      () => (BrowserPlayer.last?.audibleSamples ?? 0) > 9000,
      'the voice',
      5000
    )
    await waitFor(() => !client.isAssistantSpeaking, 'PlaybackStop', 8000)
    assert.equal(client.conversation[0].role, 'assistant')
  })

  it('finds the turns in the client, the server takes their start from the track', async () => {
    await call()
    await waitForGreeting()

    await mic.speak(0.4, false)
    await mic.speak(1, true)
    await mic.speak(1, false)

    await waitFor(() => stt.bytes.length === 1, 'the turn', 5000)
    // The second of speech, with what the client heard before confirming it
    // taken back from the track, and part of its tail
    assert.ok(
      stt.bytes[0] > 36000 && stt.bytes[0] < 72000,
      `${stt.bytes[0]} bytes`
    )
    await waitFor(() => client.conversation.length >= 3, 'the answer', 5000)
    // Played on the track, the answer brings the client back to listening
    await waitFor(() => client.isAssistantSpeaking, 'the answer to play', 5000)
    await waitFor(
      () => client.activity === 'listening',
      'the client to listen again',
      8000
    )
  })

  it('cuts the assistant off when the user speaks over it', async () => {
    await call()
    await waitForGreeting()
    server!.speak(
      'A long explanation that goes on and on, long enough for the user to lose patience and speak over it before the end'
    )
    await waitFor(() => client.isAssistantSpeaking, 'the explanation', 5000)
    // Past the moment where speech would pass for the echo of the assistant
    await new Promise((resolve) => setTimeout(resolve, 600))
    await mic.speak(0.8, true)
    await waitFor(() => client.isUserSpeaking, 'the client to hear the user')
    assert.equal(
      BrowserPlayer.last?.muted,
      true,
      'the track went quiet at once'
    )
    await waitFor(
      () => !client.isAssistantSpeaking,
      'the server to stop sending'
    )
    await mic.speak(1, false)
  })

  it('leaves the turns to a server with a VAD', async () => {
    config = { turns: { vad: new VolumeVAD() } }
    await call()
    await waitFor(() => client.isServerTurns, 'ServerTurns')
    await waitForGreeting()

    await mic.speak(1, true)
    await waitFor(() => client.isUserSpeaking, 'UserStartSpeaking', 3000)
    await mic.speak(1.2, false)
    await waitFor(() => stt.bytes.length === 1, 'the turn', 5000)
  })

  it('sends nothing while muted', async () => {
    await call()
    client.mute()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const before = serverAudioBytes
    await mic.speak(0.5, true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(serverAudioBytes, before)
    client.unmute()
    await mic.speak(0.3, false)
    assert.ok(serverAudioBytes > before, 'the microphone is back')
  })

  it('tells the server the call is over', async () => {
    await call()
    const ended = new Promise((resolve) => server!.once('End', resolve))
    await client.stop()
    await ended
    assert.ok(
      !(Speaker.getDriver() instanceof WebRtcSpeaker),
      'the speaker is given back'
    )
  })

  it('ends a call whose client never connects', async () => {
    const offerer = new BrowserPeer({})
    offerer.addTransceiver('audio')
    offerer.createDataChannel('micdrop')
    await offerer.setLocalDescription(await offerer.createOffer())
    const transport = await WebRtcTransport.accept(
      { type: 'offer', sdp: offerer.localDescription!.sdp },
      { peerConfig: { iceUseDefaultStunServer: false }, connectTimeout: 300 }
    )
    // The answer never reaches the offerer
    const [code, reason] = await new Promise<[number?, string?]>((resolve) =>
      transport.once('Close', (...args) => resolve(args))
    )
    assert.equal(code, 1006)
    assert.equal(reason, 'Connection timeout')
    await offerer.close()
  })

  it('reports a refused call as the WebSocket would', async () => {
    refuse = 401
    client = new MicdropClient()
    const errors: string[] = []
    client.on('Error', (error) => errors.push(error.code))
    await client.start({
      transport: () => new WebRtcClientTransport({ url, platform }),
      reconnect: { maxAttempts: 0 },
    })
    await waitFor(() => errors.length > 0, 'the error', 5000)
    assert.equal(errors[0], 'Unauthorized')
  })
})
