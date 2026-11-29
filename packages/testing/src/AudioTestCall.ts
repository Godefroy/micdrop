import {
  MicdropConfig,
  MicdropConversationItem,
  MicdropServerMessage,
  TurnDetector,
} from '@micdrop/server'
import { AudioInput, MicRecorder, VADConfig } from '@micdrop/core'
import { audioDuration } from './audio/signals'
import type { TurnRecord } from './records'
import {
  ConfigSource,
  resolveConfigSource,
  SimulatedCall,
  SimulatedCallOptions,
} from './SimulatedCall'
import { TestTransport } from './TestTransport'
import { sleep, waitFor } from './wait'

/** 20 ms of PCM16 mono at 16 kHz, the pace audio travels at */
const FRAME_MS = 20
const FRAME_BYTES = 640

/**
 * Who finds the turns of the user in an audio simulation:
 * - `server`: the server, with the `turns.vad` of the config, from a far end
 *   that streams everything it hears, silence included, as a phone line does
 * - `client`: the far end, with its own VAD, as the browser and app clients
 *   do, sending `StartSpeaking` and `StopSpeaking` around each turn
 * - `manual`: the test, each `play()` being one turn
 */
export type AudioTurns = 'server' | 'client' | 'manual'

export interface AudioTestCallOptions extends SimulatedCallOptions {
  /**
   * Who finds the turns of the user: `server` when the config has
   * `turns.vad`, `client` otherwise
   */
  turns?: AudioTurns

  /** VAD of the simulated client, with `turns: 'client'`, `'volume'` by default */
  clientVad?: VADConfig

  /** Turn detector of the simulated client, with `turns: 'client'` */
  clientTurnDetector?: TurnDetector

  /**
   * Whether the transport ends the call itself when the agent hangs up, as a
   * phone line does. True with `turns: 'server'`, false otherwise.
   */
  hangsUp?: boolean
}

export interface PlayOptions {
  /** Starts at this time of the call, in ms since it started */
  at?: number
  /** Starts this long from now, in ms */
  delay?: number
}

/** When a played audio went out, in ms since the call started */
export interface PlayedAudio {
  start: number
  end: number
}

/** Something that happened during the call */
export interface TimelineEvent {
  /** When, in ms since the call started */
  at: number
  type:
    | 'play-start'
    | 'play-end'
    | 'turn-start'
    | 'turn-stop'
    | 'clear'
    | 'user'
    | 'assistant'
    | 'tool-call'
    | 'end-call'
  /** The text of a message, the name of a tool */
  text?: string
}

/** A stretch of assistant voice, as the far end played it */
export interface SpeechSegment {
  /** In ms since the call started */
  start: number
  /** In ms since the call started */
  end: number
  /** Cut short by a turn of the user */
  interrupted: boolean
}

interface QueuedAudio {
  pcm: Buffer
  offset: number
  startAt: number
  started?: number
  resolve: (played: PlayedAudio) => void
}

/**
 * A call to your own `MicdropServer` config, driven with audio: recorded or
 * synthesized speech goes through your real speech to text, turn detection
 * and audio filters, in real time, so a test can check turn taking and
 * interruptions.
 *
 * ```ts
 * const call = await AudioTestCall.start(createConfig())
 * const turn = await call.say(readWav('fixtures/order.wav'))
 * await call.waitForAssistantSpeech()
 * await call.play(readWav('fixtures/stop.wav'), { delay: 300 })
 * ```
 */
export class AudioTestCall extends SimulatedCall {
  readonly mode: AudioTurns
  /** When the call started, in ms since the epoch */
  readonly startedAt = Date.now()
  /** What happened, in order */
  readonly timeline: TimelineEvent[] = []

  private queue: QueuedAudio[] = []
  private clock?: ReturnType<typeof setTimeout>
  private frames = 0
  private userSpeaking = false
  private recorder?: MicRecorder
  private input?: AudioInput
  private clears: number[] = []
  // Manual turns go one after the other
  private manualChain: Promise<unknown> = Promise.resolve()

  private constructor(
    config: MicdropConfig,
    mode: AudioTurns,
    options: AudioTestCallOptions
  ) {
    super(
      new TestTransport({
        clientTurns: mode !== 'server',
        hangsUp: options.hangsUp ?? mode === 'server',
      }),
      config,
      options
    )
    this.mode = mode
    this.transport.observe({
      clear: () => {
        this.clears.push(this.elapsed)
        this.mark('clear')
      },
    })
    this.server.on('Message', this.onConversationItem)
    this.transport.on('Close', () => this.stopClock())
    if (mode === 'client') this.startClient(options)
    if (mode !== 'manual') this.startClock()
  }

  /**
   * Starts a call, once the agent has said its first message or handed the
   * first turn to the user
   * @param config - The config of your server, or a function building it,
   *   with its real speech to text
   */
  static async start(
    config: ConfigSource,
    options: AudioTestCallOptions = {}
  ): Promise<AudioTestCall> {
    const resolved = await resolveConfigSource(config)
    const hasVad = !!(resolved.turns?.vad ?? resolved.vad)
    const mode = options.turns ?? (hasVad ? 'server' : 'client')
    if (mode === 'server' && !hasVad) {
      throw new Error('Server turns need `turns.vad` in the config')
    }
    const call = new AudioTestCall(resolved, mode, options)
    await call.waitUntilSettled('the opening of the call')
    return call
  }

  /** Time since the call started, in ms */
  get elapsed(): number {
    return Date.now() - this.startedAt
  }

  get isSettled(): boolean {
    if (this.isEnded) return true
    return super.isSettled && !this.userSpeaking && this.queue.length === 0
  }

  /**
   * Plays audio to the server, as the user speaking, in real time
   * @param pcm - PCM16 mono at 16 kHz, from `readWav()`, `tone()` or a model
   * @returns When it went out, once it all did
   */
  play(pcm: Buffer, options: PlayOptions = {}): Promise<PlayedAudio> {
    this.assertOpen()
    const startAt =
      options.at ??
      (options.delay !== undefined ? this.elapsed + options.delay : 0)
    if (this.mode === 'manual') return this.playTurn(pcm, startAt)
    return new Promise((resolve) => {
      this.queue.push({ pcm, offset: 0, startAt, resolve })
    })
  }

  /**
   * Lets time pass, the far end streaming silence meanwhile
   * @param ms - How long
   */
  async silence(ms: number): Promise<void> {
    await this.whenQueueDrained()
    await sleep(ms)
  }

  /**
   * Plays a turn of the user and waits for the answer
   * @param pcm - PCM16 mono at 16 kHz
   * @returns The turn the server heard, once the call settled
   */
  async say(pcm: Buffer, options: PlayOptions = {}): Promise<TurnRecord> {
    const before = this.turns.length
    await this.play(pcm, options)
    await waitFor(
      () => this.turns.length > before || this.isEnded,
      'the server to hear the turn',
      // The VAD hears the end of a turn after a silence
      Math.max(3000, this.options.timeout / 10)
    )
    const turn = this.turns[before] ?? this.lastTurn
    await this.settle(turn)
    return turn
  }

  /**
   * Stretches of assistant voice as the far end played them: each chunk once
   * the one before is over, cut short when the server drops the voice for a
   * turn of the user
   */
  get assistantSpeech(): SpeechSegment[] {
    const segments: SpeechSegment[] = []
    let current: SpeechSegment | undefined
    let clearIndex = 0
    const clears = this.clears
    for (const chunk of this.transport.audio) {
      const arrival = chunk.at - this.startedAt
      // Cut what was playing at each clear before this chunk
      while (clearIndex < clears.length && clears[clearIndex] <= arrival) {
        const clear = clears[clearIndex++]
        if (current && current.end > clear) {
          current.end = Math.max(current.start, clear)
          current.interrupted = true
        }
      }
      const duration = (chunk.audio.length / 2 / chunk.sampleRate) * 1000
      if (
        current &&
        arrival <= current.end + FRAME_MS &&
        !current.interrupted
      ) {
        current.end = Math.max(current.end, arrival) + duration
      } else {
        current = {
          start: arrival,
          end: arrival + duration,
          interrupted: false,
        }
        segments.push(current)
      }
    }
    for (; clearIndex < clears.length; clearIndex++) {
      const clear = clears[clearIndex]
      if (current && current.end > clear && current.start < clear) {
        current.end = clear
        current.interrupted = true
      }
    }
    return segments.map((segment) => ({
      ...segment,
      start: Math.round(segment.start),
      end: Math.round(segment.end),
    }))
  }

  /** The timeline, one line per event, to read what happened */
  formatTimeline(): string {
    return this.timeline
      .map(
        (event) =>
          `${String(event.at).padStart(6)} ms  ${event.type}${event.text ? `  ${event.text}` : ''}`
      )
      .join('\n')
  }

  async end() {
    this.stopClock()
    this.recorder?.stop()
    return super.end()
  }

  protected onMessageSent(message: MicdropServerMessage) {
    if (this.mode !== 'server') return
    if (message.type === 'UserStartSpeaking') {
      this.userSpeaking = true
      this.openTurn()
      this.mark('turn-start')
    } else if (message.type === 'UserStopSpeaking') {
      this.userSpeaking = false
      this.mark('turn-stop')
    }
  }

  private onConversationItem = (message: MicdropConversationItem) => {
    if (message.role === 'user' || message.role === 'assistant') {
      this.mark(message.role, message.content)
    } else if (message.role === 'tool_call') {
      this.mark('tool-call', message.toolName)
    }
    if (message.role === 'tool_call' && message.toolName === 'end_call') {
      this.mark('end-call')
    }
  }

  private mark(type: TimelineEvent['type'], text?: string) {
    this.timeline?.push({ at: this.elapsed, type, ...(text ? { text } : {}) })
  }

  /** The far end runs its own VAD, the way the Micdrop clients do */
  private startClient(options: AudioTestCallOptions) {
    const input = new AudioInput()
    const recorder = new MicRecorder(
      options.clientVad ?? 'volume',
      options.clientTurnDetector
    )
    recorder.on('StartSpeaking', () => {
      if (this.isEnded) return
      this.userSpeaking = true
      this.openTurn()
      this.mark('turn-start')
      this.isProcessing = false
      this.transport.command('StartSpeaking')
    })
    recorder.on('Chunk', (pcm) => {
      if (this.isEnded) return
      this.transport.pushAudio(
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      )
    })
    recorder.on('StopSpeaking', () => {
      if (this.isEnded) return
      this.userSpeaking = false
      this.mark('turn-stop')
      this.isProcessing = true
      this.transport.command('StopSpeaking')
    })
    recorder.start(input).catch(() => {})
    this.recorder = recorder
    this.input = input
  }

  /**
   * Streams the line every 20 ms, in real time: the audio being played, or
   * silence. Each frame goes at its time since the call started, so a slow
   * frame does not delay the ones after it.
   */
  private startClock() {
    const tick = () => {
      this.clock = undefined
      if (this.isEnded) return
      this.sendFrame(this.nextFrame())
      this.frames++
      const next = this.startedAt + this.frames * FRAME_MS - Date.now()
      this.clock = setTimeout(tick, Math.max(0, next))
    }
    this.clock = setTimeout(tick, FRAME_MS)
  }

  private stopClock() {
    if (this.clock) clearTimeout(this.clock)
    this.clock = undefined
  }

  /** The next 20 ms of the line */
  private nextFrame(): Buffer {
    const frame = Buffer.alloc(FRAME_BYTES)
    const audio = this.queue[0]
    if (!audio || audio.startAt > this.elapsed) return frame
    if (audio.started === undefined) {
      audio.started = this.elapsed
      this.mark('play-start')
    }
    const end = Math.min(audio.offset + FRAME_BYTES, audio.pcm.length)
    audio.pcm.copy(frame, 0, audio.offset, end)
    audio.offset = end
    if (audio.offset >= audio.pcm.length) {
      this.queue.shift()
      const played = { start: audio.started, end: this.elapsed + FRAME_MS }
      this.mark('play-end')
      // Resolved once the frame is sent
      queueMicrotask(() => audio.resolve(played))
    }
    return frame
  }

  private sendFrame(frame: Buffer) {
    if (this.mode === 'server') {
      this.transport.pushAudio(frame)
    } else if (this.input) {
      this.input.pushPcm16(
        new Int16Array(frame.buffer, frame.byteOffset, frame.byteLength >> 1),
        16000
      )
    }
  }

  private async whenQueueDrained() {
    await waitFor(
      () => this.queue.length === 0 || this.isEnded,
      'the audio to be played',
      Math.max(
        this.options.timeout,
        this.queue.reduce((sum, audio) => sum + audioDuration(audio.pcm), 0) +
          5000
      )
    )
  }

  /** Plays one turn, between `StartSpeaking` and `StopSpeaking` */
  private playTurn(pcm: Buffer, startAt: number): Promise<PlayedAudio> {
    const run = async () => {
      const wait = startAt - this.elapsed
      if (wait > 0) await sleep(wait)
      if (this.isEnded) return { start: this.elapsed, end: this.elapsed }
      const start = this.elapsed
      this.openTurn()
      this.mark('turn-start')
      this.mark('play-start')
      this.userSpeaking = true
      this.isProcessing = false
      this.transport.command('StartSpeaking')
      for (let offset = 0; offset < pcm.length; offset += FRAME_BYTES) {
        if (this.isEnded) break
        this.transport.pushAudio(pcm.subarray(offset, offset + FRAME_BYTES))
        const due = start + ((offset + FRAME_BYTES) / FRAME_BYTES) * FRAME_MS
        await sleep(Math.max(0, due - this.elapsed))
      }
      this.mark('play-end')
      this.mark('turn-stop')
      this.userSpeaking = false
      this.isProcessing = true
      if (!this.isEnded) this.transport.command('StopSpeaking')
      return { start, end: this.elapsed }
    }
    const played = this.manualChain.then(run)
    this.manualChain = played.catch(() => {})
    return played
  }
}
