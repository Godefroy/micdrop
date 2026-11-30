import {
  decodeClientMessage,
  DEFAULT_SAMPLE_RATE,
  encodeServerMessage,
  MicdropServerMessage,
  MicdropTransport,
  Pcm16Resampler,
} from '@micdrop/server'
import {
  MediaStreamTrack,
  RTCPeerConnection,
  RTCRtpCodecParameters,
  RtpHeader,
  RtpPacket,
  type RTCDataChannel,
  type RTCPeerConnectionConfig,
} from 'werift'
import {
  DATA_CHANNEL_LABEL,
  decodeStartSpeaking,
  MicdropWebRtcAnswer,
  MicdropWebRtcOffer,
  PLAYBACK_START,
  PLAYBACK_STOP,
} from '../protocol'
import {
  createOpusScriptCodec,
  OPUS_FRAME_SAMPLES,
  OPUS_SAMPLE_RATE,
  OpusCodec,
  OpusCodecFactory,
} from './opus'

export interface WebRtcIceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

export interface WebRtcTransportOptions {
  /**
   * STUN and TURN servers. A server with a public address needs none, one
   * behind a NAT needs a STUN server to learn its address, and the users on
   * networks that block UDP need a TURN server.
   */
  iceServers?: WebRtcIceServer[]
  /** Creates the Opus codec of each call, libopus in WebAssembly by default */
  codec?: OpusCodecFactory
  /**
   * More options of the werift peer connection: `icePortRange` to open only
   * a few UDP ports, `iceAdditionalHostAddresses` to announce the public
   * address of a server behind a NAT
   */
  peerConfig?: RTCPeerConnectionConfig
  /** How long the server gathers its candidates before answering, 3000 ms */
  gatheringTimeout?: number
  /** How long a lost connection may take to come back before the call ends, 5000 ms */
  disconnectTimeout?: number
  /**
   * How long the client has to open the call once answered, 15000 ms. A
   * client that never connects, behind a network that blocks it for
   * instance, ends the call rather than holding it open.
   */
  connectTimeout?: number
}

const FRAME_DURATION = 20 // ms
const FRAME_BYTES = OPUS_FRAME_SAMPLES * 2
// How much user audio is kept for the turns a client opens a little late
const PREROLL_MAX = 2000 // ms
// Delay of the jitter buffer of the client, which plays the last frame sent
// about this much later
const PLAYOUT_DELAY = 200 // ms
// Gaps longer than this are a pause of the sender, not lost packets
const MAX_CONCEALED_FRAMES = 10

/**
 * A call carried by WebRTC: the user and the assistant as Opus audio tracks,
 * the Micdrop protocol on a data channel.
 *
 * It holds up better than a WebSocket on a weak network, a lost packet being
 * skipped rather than resent, and the browser cancels the echo of an audio
 * track better than that of audio it plays itself. It runs on werift, an
 * implementation of WebRTC in TypeScript, with nothing native to build.
 *
 * The client posts its offer to the server, which answers with
 * {@link WebRtcTransport.accept}:
 *
 * ```ts
 * app.post('/call', async (req, res) => {
 *   const transport = await WebRtcTransport.accept(req.body)
 *   res.json(transport.answer)
 *   new MicdropServer(transport, config)
 * })
 * ```
 */
export class WebRtcTransport extends MicdropTransport {
  readonly clientTurns = true

  /** What to send back to the client, once accepted */
  public answer!: MicdropWebRtcAnswer

  private pc: RTCPeerConnection
  private outputTrack = new MediaStreamTrack({ kind: 'audio' })
  private channel?: RTCDataChannel
  private codec: OpusCodec
  private closed = false
  private pendingMessages: string[] = []

  // Assistant voice, in frames of 20 ms at 48 kHz, sent at the pace it plays
  private frames: Buffer[] = []
  private remainder = Buffer.alloc(0)
  private resampler?: Pcm16Resampler
  private resamplerRate = 0
  private playing = false
  private pacer?: ReturnType<typeof setInterval>
  private nextFrameAt = 0
  private payloadType = 111
  private readonly ssrc = Math.floor(Math.random() * 0xffffffff)
  private sequenceNumber = Math.floor(Math.random() * 0xffff)
  private timestamp = Math.floor(Math.random() * 0xffffffff)

  // User audio
  private lastSequence?: number
  private preroll: Buffer[] = []
  private prerollBytes = 0
  private disconnectTimer?: ReturnType<typeof setTimeout>
  private connectTimer?: ReturnType<typeof setTimeout>

  private constructor(private options: WebRtcTransportOptions = {}) {
    super()
    this.codec = (options.codec ?? createOpusScriptCodec)()
    this.pc = new RTCPeerConnection({
      ...options.peerConfig,
      iceServers: options.iceServers ?? options.peerConfig?.iceServers ?? [],
      codecs: {
        audio: [
          new RTCRtpCodecParameters({
            mimeType: 'audio/opus',
            clockRate: OPUS_SAMPLE_RATE,
            channels: 2,
          }),
        ],
      },
    })
  }

  /**
   * Answers the offer of a client
   * @param offer - What the client posted, its parameters included
   * @param options - ICE servers, codec and network settings
   * @returns The transport of the call, with the `answer` to send back
   */
  static async accept(
    offer: MicdropWebRtcOffer,
    options: WebRtcTransportOptions = {}
  ): Promise<WebRtcTransport> {
    if (offer?.type !== 'offer' || typeof offer.sdp !== 'string') {
      throw new Error('Not a WebRTC offer')
    }
    const transport = new WebRtcTransport(options)
    try {
      await transport.negotiate(offer)
    } catch (error) {
      transport.close(1011, 'Negotiation failed')
      throw error
    }
    if (offer.params !== undefined) transport.receiveParams(offer.params)
    transport.connectTimer = setTimeout(
      () => transport.finish(1006, 'Connection timeout'),
      options.connectTimeout ?? 15000
    )
    return transport
  }

  get isOpen(): boolean {
    return !this.closed
  }

  send(message: MicdropServerMessage) {
    this.sendText(encodeServerMessage(message))
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    if (this.closed) return
    if (sampleRate !== this.resamplerRate) {
      this.resamplerRate = sampleRate
      this.resampler =
        sampleRate === OPUS_SAMPLE_RATE
          ? undefined
          : new Pcm16Resampler(sampleRate, OPUS_SAMPLE_RATE)
    }
    const pcm = this.resampler ? this.resampler.process(audio) : audio
    let data = Buffer.concat([this.remainder, pcm])
    while (data.length >= FRAME_BYTES) {
      this.frames.push(data.subarray(0, FRAME_BYTES))
      data = data.subarray(FRAME_BYTES)
    }
    this.remainder = data
  }

  clearAudio() {
    this.frames = []
    this.remainder = Buffer.alloc(0)
    this.resampler?.reset()
    this.setPlaying(false)
  }

  async waitForPlayback(): Promise<void> {
    // The last incomplete frame goes too, padded with silence
    if (this.remainder.length) {
      const frame = Buffer.alloc(FRAME_BYTES)
      this.remainder.copy(frame)
      this.frames.push(frame)
      this.remainder = Buffer.alloc(0)
    }
    while (!this.closed && this.frames.length) {
      await new Promise((resolve) => setTimeout(resolve, FRAME_DURATION))
    }
    await new Promise((resolve) => setTimeout(resolve, PLAYOUT_DELAY))
  }

  close(code = 1000, reason?: string) {
    if (this.closed) return
    // Says why before leaving, as a WebSocket close frame would, and gives
    // the message a moment to leave
    this.sendText(`Close ${code}${reason ? ` ${reason}` : ''}`)
    this.finish(code, reason, CLOSE_FLUSH)
  }

  private async negotiate(offer: MicdropWebRtcOffer) {
    const pc = this.pc
    pc.ondatachannel = ({ channel }) => this.attachChannel(channel)
    pc.ontrack = ({ track }) => {
      track.onReceiveRtp.subscribe((rtp, _extensions, info) => {
        if (info && info.type !== 'media') return
        this.onRtp(rtp)
      })
    }
    pc.onconnectionstatechange = () => this.onConnectionState()

    await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp })
    pc.addTrack(this.outputTrack)
    const gathered = this.trackGathering()
    await pc.setLocalDescription(await pc.createAnswer())
    await gathered

    const sdp = pc.localDescription!.sdp
    const payloadType = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1]
    if (payloadType) this.payloadType = Number(payloadType)
    this.answer = { type: 'answer', sdp }
  }

  /**
   * Resolves once the candidates are gathered. werift does not always say
   * so, so a pause in the flow of candidates counts as the end: they all
   * arrive within a few tens of milliseconds, the reflexive ones included.
   */
  private trackGathering(): Promise<void> {
    return new Promise((resolve) => {
      const pc = this.pc
      let quietTimer: ReturnType<typeof setTimeout> | undefined
      const timer = setTimeout(done, this.options.gatheringTimeout ?? 3000)
      function done() {
        clearTimeout(timer)
        if (quietTimer) clearTimeout(quietTimer)
        pc.onicecandidate = null
        pc.onicegatheringstatechange = null
        resolve()
      }
      pc.onicecandidate = (event) => {
        if (!event.candidate) return done()
        if (quietTimer) clearTimeout(quietTimer)
        quietTimer = setTimeout(done, GATHERING_QUIET)
      }
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') done()
      }
    })
  }

  private attachChannel(channel: RTCDataChannel) {
    if (channel.label !== DATA_CHANNEL_LABEL) return
    this.channel = channel
    channel.onmessage = (event) => {
      const data: unknown = event.data
      if (typeof data === 'string') this.onText(data)
      else if (Buffer.isBuffer(data)) this.onText(data.toString())
      else if (data instanceof ArrayBuffer)
        this.onText(Buffer.from(data).toString())
    }
    channel.onclose = () => this.finish(1005, undefined)
    const flush = () => {
      if (this.connectTimer) clearTimeout(this.connectTimer)
      this.connectTimer = undefined
      const messages = this.pendingMessages
      this.pendingMessages = []
      for (const text of messages) channel.send(text)
      this.startPacer()
    }
    if (channel.readyState === 'open') flush()
    else channel.onopen = flush
  }

  private onConnectionState() {
    const state = this.pc.connectionState
    this.logger.debug('Connection state', { state })
    if (state === 'connected') {
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer)
      this.disconnectTimer = undefined
    } else if (state === 'disconnected') {
      // A network change can bring it back
      this.disconnectTimer ??= setTimeout(
        () => this.finish(1006, 'Connection lost'),
        this.options.disconnectTimeout ?? 5000
      )
    } else if (state === 'failed' || state === 'closed') {
      this.finish(1006, `Connection ${state}`)
    }
  }

  private onText(text: string) {
    const preroll = decodeStartSpeaking(text)
    if (preroll !== undefined) {
      this.logger.debug('Command', {
        command: 'StartSpeaking',
        prerollMs: preroll,
      })
      this.emit('Command', { type: 'StartSpeaking', preroll })
      // The beginning of the turn, which the track sent before the command
      const audio = this.takePreroll(preroll)
      if (audio.length) this.emit('Audio', audio)
      return
    }
    const command = decodeClientMessage(text)
    if (command) {
      this.logger.debug('Command', { command: text })
      this.emit('Command', command)
      return
    }
    try {
      this.receiveParams(JSON.parse(text))
    } catch {
      this.logger.warn('Unknown message', { message: text.substring(0, 100) })
    }
  }

  private onRtp(rtp: RtpPacket) {
    if (this.closed) return
    const sequence = rtp.header.sequenceNumber
    if (this.lastSequence !== undefined) {
      const gap = (sequence - this.lastSequence + 0x10000) & 0xffff
      // Late or repeated, its moment has passed
      if (gap === 0 || gap > 0x8000) return
      // Lost packets come back as silence, so the turn keeps its timing
      const lost = gap - 1
      if (lost > 0 && lost <= MAX_CONCEALED_FRAMES) {
        this.receiveAudio(
          Buffer.alloc(
            ((DEFAULT_SAMPLE_RATE * FRAME_DURATION) / 1000) * 2 * lost
          )
        )
      }
    }
    this.lastSequence = sequence
    if (rtp.payload.length === 0) return
    try {
      this.receiveAudio(this.codec.decode(rtp.payload))
    } catch (error) {
      this.logger.trace('Undecodable packet', { error })
    }
  }

  private receiveAudio(pcm: Buffer) {
    this.preroll.push(pcm)
    this.prerollBytes += pcm.length
    const max = ((DEFAULT_SAMPLE_RATE * PREROLL_MAX) / 1000) * 2
    while (this.prerollBytes - this.preroll[0].length >= max) {
      this.prerollBytes -= this.preroll.shift()!.length
    }
    this.emit('Audio', pcm)
  }

  /** The last `duration` ms of user audio */
  private takePreroll(duration: number): Buffer {
    const bytes = Math.round((DEFAULT_SAMPLE_RATE * duration) / 1000) * 2
    if (bytes === 0) return Buffer.alloc(0)
    const all = Buffer.concat(this.preroll)
    return all.subarray(Math.max(0, all.length - bytes))
  }

  private startPacer() {
    if (this.pacer || this.closed) return
    this.nextFrameAt = performance.now()
    this.pacer = setInterval(() => this.pace(), FRAME_DURATION / 2)
  }

  /** Sends every frame due, silence when the assistant is quiet */
  private pace() {
    const now = performance.now()
    // The process stalled: start again from now rather than catching up
    if (now - this.nextFrameAt > 10 * FRAME_DURATION) this.nextFrameAt = now
    while (this.nextFrameAt <= now) {
      this.sendFrame()
      this.nextFrameAt += FRAME_DURATION
    }
  }

  private sendFrame() {
    const frame = this.frames.shift()
    const talkspurt = !!frame && !this.playing
    if (frame) this.setPlaying(true)
    else if (this.playing) this.setPlaying(false)

    let payload: Buffer
    try {
      payload = this.codec.encode(frame ?? SILENCE)
    } catch (error) {
      this.logger.warn('Encoding failed', { error })
      return
    }
    const header = new RtpHeader({
      payloadType: this.payloadType,
      sequenceNumber: this.sequenceNumber,
      timestamp: this.timestamp,
      ssrc: this.ssrc,
      marker: talkspurt,
    })
    this.sequenceNumber = (this.sequenceNumber + 1) & 0xffff
    this.timestamp = (this.timestamp + OPUS_FRAME_SAMPLES) >>> 0
    this.outputTrack.writeRtp(new RtpPacket(header, payload))
  }

  private setPlaying(playing: boolean) {
    if (playing === this.playing) return
    this.playing = playing
    this.sendText(playing ? PLAYBACK_START : PLAYBACK_STOP)
  }

  private sendText(text: string) {
    if (this.closed) return
    const channel = this.channel
    if (channel?.readyState === 'open') channel.send(text)
    else this.pendingMessages.push(text)
  }

  private finish(code: number, reason: string | undefined, delay = 0) {
    if (this.closed) return
    this.closed = true
    if (this.pacer) clearInterval(this.pacer)
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer)
    if (this.connectTimer) clearTimeout(this.connectTimer)
    this.frames = []
    this.codec.destroy()
    const closePeer = () => this.pc.close().catch(() => undefined)
    if (delay) setTimeout(closePeer, delay)
    else closePeer()
    this.emit('Close', code, reason)
  }
}

const SILENCE = Buffer.alloc(FRAME_BYTES)

// Gathering counts as over once no candidate came for this long
const GATHERING_QUIET = 200 // ms

// How long a close waits for its message to reach the client
const CLOSE_FLUSH = 100 // ms
