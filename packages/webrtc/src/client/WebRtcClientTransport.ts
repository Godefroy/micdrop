import {
  decodeServerMessage,
  encodeClientMessage,
  Mic,
  MicdropClientMessage,
  MicdropClientTransport,
  Speaker,
  SpeakerDriver,
} from '@micdrop/client'
import {
  DATA_CHANNEL_LABEL,
  encodeStartSpeaking,
  MicdropWebRtcAnswer,
  MicdropWebRtcOffer,
  PLAYBACK_START,
  PLAYBACK_STOP,
} from '../protocol'
import type { WebRtcMicTrack, WebRtcPlatform } from './platform'
import { WebRtcSpeaker } from './WebRtcSpeaker'

export interface WebRtcClientOptions {
  /** Address the offer is posted to, where the server answers it */
  url: string
  /** Headers of that request, to authenticate the call for instance */
  headers?: Record<string, string>
  /** STUN and TURN servers, the user behind a strict network needs TURN */
  iceServers?: {
    urls: string | string[]
    username?: string
    credential?: string
  }[]
  /** How long the browser gathers its candidates before posting, 2000 ms */
  gatheringTimeout?: number
  /** How long a lost connection may take to come back, 5000 ms */
  disconnectTimeout?: number
}

/**
 * Carries a call to a `WebRtcTransport` of `@micdrop/webrtc/server`: the
 * microphone as an Opus track, the assistant voice on the track the server
 * sends back, and the Micdrop protocol on a data channel.
 *
 * The client keeps detecting the turns on its microphone, and the server
 * takes the beginning of each turn back from the track. Told `ServerTurns`,
 * the client leaves the turns to the server, as over a WebSocket.
 */
export class WebRtcClientTransport extends MicdropClientTransport {
  readonly sendsMic = true
  readonly connectionTimeout = 15000

  private state: 'idle' | 'connecting' | 'open' | 'closed' = 'idle'
  private pc?: any
  private channel?: any
  private mic?: WebRtcMicTrack
  private sender?: any
  private muted = false
  private speaker = new WebRtcSpeaker()
  private previousSpeaker?: SpeakerDriver
  private disconnectTimer?: ReturnType<typeof setTimeout>

  constructor(
    private options: WebRtcClientOptions & { platform: WebRtcPlatform }
  ) {
    super()
  }

  get isOpen(): boolean {
    return this.state === 'open'
  }

  get isConnecting(): boolean {
    return this.state === 'connecting'
  }

  // Read through a getter, an await can close the call under the compiler
  private get isClosed(): boolean {
    return this.state === 'closed'
  }

  connect(params?: Record<string, any>) {
    if (this.state !== 'idle') return
    this.state = 'connecting'
    this.start(params).catch((error) => {
      if (this.state === 'closed') return
      console.error('[MicdropClient] WebRTC connection failed', error)
      this.end({ code: 1006, reason: error?.message })
    })
  }

  send(message: MicdropClientMessage) {
    if (this.channel?.readyState !== 'open') return
    this.channel.send(
      message.type === 'StartSpeaking'
        ? encodeStartSpeaking(message.preroll)
        : encodeClientMessage(message)
    )
  }

  // The microphone goes on the track
  sendAudio() {}

  setMicMuted(muted: boolean) {
    if (muted === this.muted) return
    this.muted = muted
    this.applyMicTrack()
  }

  close() {
    if (this.state === 'closed') return
    this.state = 'closed'
    this.teardown()
  }

  private async start(params?: Record<string, any>) {
    const { platform } = this.options
    const pc = new platform.RTCPeerConnection({
      iceServers: this.options.iceServers ?? [],
    })
    this.pc = pc

    this.mic = await platform.getMicTrack()
    if (this.isClosed) return this.teardown()
    this.sender = pc.addTrack(
      this.mic.track,
      ...(this.mic.stream ? [this.mic.stream] : [])
    )
    if (this.muted) this.applyMicTrack()
    Mic.on('StreamChange', this.onMicStreamChange)

    const channel = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true })
    this.channel = channel
    channel.onopen = () => this.onOpen()
    channel.onmessage = (event: { data: unknown }) => {
      const data = event.data
      this.onText(
        typeof data === 'string'
          ? data
          : new TextDecoder().decode(data as ArrayBuffer)
      )
    }
    channel.onclose = () =>
      this.end({ code: 1006, reason: 'Data channel closed' })

    pc.ontrack = (event: { track: any; streams?: any[] }) => {
      if (event.track?.kind !== 'audio') return
      this.speaker.attach(
        platform.createPlayer(event.track, event.streams?.[0])
      )
    }
    pc.onconnectionstatechange = () => this.onConnectionState()

    await pc.setLocalDescription(await pc.createOffer())
    await this.waitForGathering()
    if (this.isClosed) return

    const offer: MicdropWebRtcOffer = {
      type: 'offer',
      sdp: pc.localDescription.sdp,
      ...(params ? { params } : {}),
    }
    const response = await (platform.fetch ?? fetch)(this.options.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...this.options.headers },
      body: JSON.stringify(offer),
    })
    if (this.isClosed) return
    if (!response.ok) {
      this.end({
        code: closeCodeOfStatus(response.status),
        reason: await response.text().catch(() => undefined),
      })
      return
    }
    const answer = (await response.json()) as MicdropWebRtcAnswer
    if (this.isClosed) return
    await pc.setRemoteDescription(answer)
  }

  private waitForGathering(): Promise<void> {
    const pc = this.pc
    if (pc.iceGatheringState === 'complete') return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.options.gatheringTimeout ?? 2000)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState !== 'complete') return
        clearTimeout(timer)
        resolve()
      }
    })
  }

  private onOpen() {
    if (this.state !== 'connecting') return
    this.state = 'open'
    // The voice of the call plays through its track while it lasts
    try {
      this.previousSpeaker = Speaker.getDriver()
    } catch {
      this.previousSpeaker = undefined
    }
    Speaker.setDriver(this.speaker)
    this.emit('Open')
  }

  private onText(text: string) {
    if (text === PLAYBACK_START) {
      this.speaker.playbackStarted()
      return
    }
    if (text === PLAYBACK_STOP) {
      this.speaker.playbackStopped()
      return
    }
    const close = /^Close (\d+)(?: (.*))?$/.exec(text)
    if (close) {
      this.end({ code: Number(close[1]), reason: close[2] })
      return
    }
    let message
    try {
      message = decodeServerMessage(text)
    } catch (error) {
      console.error('[MicdropClient] Error parsing message:', text, error)
      return
    }
    if (message?.type === 'SampleRate') return
    if (message) this.emit('Message', message)
  }

  private onConnectionState() {
    const state = this.pc?.connectionState
    if (state === 'connected') {
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer)
      this.disconnectTimer = undefined
    } else if (state === 'disconnected') {
      this.disconnectTimer ??= setTimeout(
        () => this.end({ code: 1006, reason: 'Connection lost' }),
        this.options.disconnectTimeout ?? 5000
      )
    } else if (state === 'failed') {
      this.end({ code: 1006, reason: 'Connection failed' })
    }
  }

  private onMicStreamChange = () => {
    this.options.platform
      .getMicTrack()
      .then((mic) => {
        if (this.state === 'closed') return mic.release?.()
        this.mic?.release?.()
        this.mic = mic
        this.applyMicTrack()
      })
      .catch((error) => {
        console.error(
          '[MicdropClient] The new microphone cannot be sent',
          error
        )
      })
  }

  /** Sends the microphone, or nothing at all while muted */
  private applyMicTrack() {
    const track = this.mic?.track
    // A disabled track sends silence on every platform, even where replacing
    // it with nothing is not supported
    if (track) track.enabled = !this.muted
    if (!this.sender) return
    Promise.resolve(this.sender.replaceTrack(this.muted ? null : track)).catch(
      () => undefined
    )
  }

  /** The call ended on the other side, or failed */
  private end(event: { code?: number; reason?: string }) {
    if (this.state === 'closed') return
    this.state = 'closed'
    this.teardown()
    this.emit('Close', event)
  }

  private teardown() {
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer)
    Mic.off('StreamChange', this.onMicStreamChange)
    if (this.channel) {
      this.channel.onclose = null
      this.channel.onmessage = null
    }
    try {
      this.pc?.close()
    } catch {
      // Already closed
    }
    this.mic?.release?.()
    this.speaker.detach()
    // Gives the speaker back to the platform, unless another call took it
    try {
      if (Speaker.getDriver() === this.speaker && this.previousSpeaker) {
        Speaker.setDriver(this.previousSpeaker)
      }
    } catch {
      // No speaker driver at all
    }
  }
}

/** The close code a WebSocket server would have given for the same refusal */
function closeCodeOfStatus(status: number): number {
  if (status === 400) return 4400
  if (status === 401 || status === 403) return 4401
  if (status === 404) return 4404
  if (status >= 500) return 1011
  return 1006
}
