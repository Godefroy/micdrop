import { OpenaiRealtime, OpenaiRealtimeOptions } from '@micdrop/openai'
import { MicdropModel, RealtimeOptions } from '@micdrop/server'

/**
 * Eleven Realtime, a model hearing the user and answering with its voice
 *
 * @see https://elevenlabs.io/docs/eleven-agents/guides/openai-realtime-compatibility
 *
 * The API speaks the protocol of the OpenAI Realtime API, so
 * `ElevenLabsRealtime` shares the turns, interruptions and tool calls of
 * `OpenaiRealtime`. The Micdrop client tells when the user speaks, so the
 * server side turn detection is off. What the API does differently:
 * - The key goes in the `xi-api-key` header, and the model in the session.
 * - A response follows the conversation and ignores its instructions, so a
 *   text to read is asked for in a message of the user.
 * - System messages are dropped, so they are sent as messages of the user.
 * - The transcript of an answer carries the audio tags the voice performs,
 *   such as `[laughs]`, which the conversation leaves out.
 * - A response asked for while another one runs is refused with an error that
 *   does not name the request.
 */

export interface ElevenLabsRealtimeOptions extends RealtimeOptions {
  apiKey: string
  /** `eleven_realtime_v1_mini` by default */
  model?: 'eleven_realtime_v1_mini' | 'eleven_realtime_v1_max' | (string & {})
  /** Name or id of an ElevenLabs voice, `default` by default */
  voice?: string
  /** Language of the user, such as `fr`, which helps the transcription */
  language?: string
  temperature?: number
  /** Length of a session in seconds, up to 7200, before it is renewed */
  maxDuration?: number
  connectionTimeout?: number
  retryDelay?: number
  maxRetry?: number
}

const REALTIME_URL = 'wss://api.elevenlabs.io/v1/convai/realtime'
const DEFAULT_MODEL = 'eleven_realtime_v1_mini'
const DEFAULT_VOICE = 'default'
// The API closes a session after 600 s unless told otherwise
const DEFAULT_MAX_DURATION = 7200
const SAMPLE_RATE = 24000 // The only rate of the API, in and out

const SYSTEM_MESSAGE_PREFIX = '(System message, not said by the user)'
// An audio tag such as [laughs], and the space after it
const AUDIO_TAG = /\[[^\]\n]*\]\s*/g
const ENDS_WITH_AUDIO_TAG = /\[[^\]\n]*\]\s*$/
const MAX_AUDIO_TAG_LENGTH = 40

const MODELS: MicdropModel[] = [
  {
    id: 'eleven_realtime_v1_mini',
    description: 'Fast, natural conversation, at a lower cost',
  },
  {
    id: 'eleven_realtime_v1_max',
    description: 'Complex instructions and multi-step tool calls',
  },
]

export class ElevenLabsRealtime extends OpenaiRealtime {
  /**
   * Lists the Eleven Realtime models, as the documentation of the API gives
   * them, the models endpoint leaving them out
   */
  static listModels(): Promise<MicdropModel[]> {
    return Promise.resolve(MODELS.map((model) => ({ ...model })))
  }

  // Id of the last response asked for, which a refusal does not name
  private lastRequestId?: string
  // Transcript of the response being given: what is held back while it may
  // end with the start of an audio tag, and whether the last piece ended
  // with a tag, whose following space goes with it
  private transcript?: { responseId: string; held: string; afterTag: boolean }

  constructor(options: ElevenLabsRealtimeOptions) {
    super(options as OpenaiRealtimeOptions)
  }

  private get elevenOptions() {
    return this.options as unknown as ElevenLabsRealtimeOptions
  }

  protected get model() {
    return this.elevenOptions.model || DEFAULT_MODEL
  }

  protected headers(apiKey: string) {
    return { 'xi-api-key': apiKey }
  }

  protected endpoint() {
    return REALTIME_URL
  }

  get sampleRate() {
    return SAMPLE_RATE
  }

  protected sessionConfig(): object {
    const { voice, language, temperature, maxDuration } = this.elevenOptions
    return {
      type: 'realtime',
      model: this.model,
      instructions: this.options.systemPrompt,
      output_modalities: ['audio'],
      max_duration_seconds: maxDuration ?? DEFAULT_MAX_DURATION,
      ...(temperature !== undefined ? { temperature } : {}),
      audio: {
        input: {
          // Audio of the client, resampled from 16 kHz
          format: { type: 'audio/pcm', rate: SAMPLE_RATE },
          // The Micdrop client detects when the user speaks
          turn_detection: null,
          ...(language ? { transcription: { language } } : {}),
        },
        output: {
          format: { type: 'audio/pcm', rate: SAMPLE_RATE },
          voice: voice || DEFAULT_VOICE,
        },
      },
      tools: this.functionTools(),
    }
  }

  protected speakText(text: string) {
    super.injectMessage(
      'user',
      `Say exactly the following text, word for word, and nothing else: ${text}`
    )
    this.generate()
  }

  protected injectMessage(role: 'user' | 'assistant' | 'system', text: string) {
    if (role === 'system') {
      super.injectMessage('user', `${SYSTEM_MESSAGE_PREFIX} ${text}`)
      return
    }
    super.injectMessage(role, text)
  }

  protected send(event: object): boolean {
    const { type, event_id } = event as { type?: string; event_id?: string }
    if (type === 'response.create') this.lastRequestId = event_id
    return super.send(event)
  }

  protected handleMessage(message: any) {
    switch (message?.type) {
      case 'response.created':
        this.transcript = undefined
        return super.handleMessage(message)

      case 'response.output_audio_transcript.delta':
        return this.addTranscript(message)

      case 'response.done':
        this.flushTranscript(message.response?.id)
        return super.handleMessage(message)

      case 'error':
        // The refused request is the last one, the only one sent while a
        // response ran
        if (
          message.error?.code === 'conversation_already_has_active_response' &&
          !message.error.event_id
        ) {
          return super.handleMessage({
            ...message,
            error: { ...message.error, event_id: this.lastRequestId },
          })
        }
        return super.handleMessage(message)

      default:
        return super.handleMessage(message)
    }
  }

  /** Passes on the transcript, without the audio tags the voice performs */
  private addTranscript(message: any, final = false) {
    const state =
      this.transcript && this.transcript.responseId === message.response_id
        ? this.transcript
        : { responseId: message.response_id, held: '', afterTag: false }
    this.transcript = state
    let text = state.held + (message.delta ?? '')
    state.held = ''
    const tagStart = text.lastIndexOf('[')
    if (
      !final &&
      tagStart !== -1 &&
      !text.includes(']', tagStart) &&
      text.length - tagStart <= MAX_AUDIO_TAG_LENGTH
    ) {
      state.held = text.slice(tagStart)
      text = text.slice(0, tagStart)
    }
    // The space after a tag that ended the previous piece
    if (state.afterTag) text = text.trimStart()
    if (text === '') return
    state.afterTag = ENDS_WITH_AUDIO_TAG.test(text)
    const visible = text.replace(AUDIO_TAG, '')
    if (visible === '') return
    super.handleMessage({ ...message, delta: visible })
  }

  /** Passes on what was held back, a bracket that opened no tag */
  private flushTranscript(responseId?: string) {
    if (!responseId || this.transcript?.responseId !== responseId) return
    if (this.transcript.held !== '') {
      this.addTranscript(
        {
          type: 'response.output_audio_transcript.delta',
          response_id: responseId,
          delta: '',
        },
        true
      )
    }
    this.transcript = undefined
  }

  destroy() {
    super.destroy()
    this.transcript = undefined
  }
}
