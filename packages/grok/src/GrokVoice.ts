import { OpenaiRealtime, OpenaiRealtimeOptions } from '@micdrop/openai'
import { MicdropModel, RealtimeOptions } from '@micdrop/server'
import { GrokServerTool, GrokVoiceName } from './types'

/**
 * Grok Voice Agent API, a model hearing the user and answering with its voice
 *
 * @see https://docs.x.ai/developers/model-capabilities/audio/speech-to-speech
 * @see https://docs.x.ai/developers/rest-api-reference/inference/voice
 *
 * The API speaks the protocol of the OpenAI Realtime API, so `GrokVoice`
 * shares the turns, interruptions and tool calls of `OpenaiRealtime`, and
 * only differs in its session settings. The Micdrop client tells when the
 * user speaks, so the server side turn detection is off.
 */

export interface GrokVoiceOptions extends RealtimeOptions {
  apiKey: string
  /** `grok-voice-latest` by default, which follows the newest model */
  model?: 'grok-voice-latest' | 'grok-voice-3.0' | (string & {})
  /** `eve` by default, or the id of a custom voice */
  voice?: GrokVoiceName
  /** Language of the user, as a BCP-47 code, which helps the transcription */
  language?: string
  /** Names and terms the transcription should expect, 100 at most */
  keyterms?: string[]
  /**
   * Whether the model reasons before speaking, which it does by default.
   * `none` brings the first word forward.
   */
  reasoningEffort?: 'none' | 'high'
  /**
   * Tools the API runs itself, such as `web_search` or `x_search`, next to
   * the tools of the agent
   */
  serverTools?: GrokServerTool[]
  /**
   * Words to say differently from how they are written, such as
   * `{ 'Micdrop': 'Mike drop' }`. The transcript keeps the written form.
   */
  replace?: Record<string, string>
  /** Speed of the voice, from 0.7 to 1.5 */
  speed?: number
  connectionTimeout?: number
  retryDelay?: number
  maxRetry?: number
}

const DEFAULT_MODEL = 'grok-voice-latest'
const DEFAULT_VOICE = 'eve'
// The API takes the audio of the Micdrop client at its own rate
const INPUT_SAMPLE_RATE = 16000
const OUTPUT_SAMPLE_RATE = 24000

const MODELS: MicdropModel[] = [
  {
    id: 'grok-voice-latest',
    description: 'Follows the newest Grok Voice model',
    reasoning: true,
  },
  { id: 'grok-voice-3.0', reasoning: true },
  { id: 'grok-voice-2.0', deprecated: true },
]

export class GrokVoice extends OpenaiRealtime {
  /** Lists the Grok Voice models, as the documentation of the API gives them */
  static listModels(): Promise<MicdropModel[]> {
    return Promise.resolve(MODELS.map((model) => ({ ...model })))
  }

  // Assistant messages added to the conversation and not sent yet, in case
  // the model is about to say them, which adds them itself
  private heldMessages: string[] = []
  // Turns of the user whose transcript was recorded, by item id
  private transcribedItems = new Set<string>()

  constructor(options: GrokVoiceOptions) {
    super(options as OpenaiRealtimeOptions)
  }

  private get grokOptions() {
    return this.options as unknown as GrokVoiceOptions
  }

  protected get model() {
    return this.grokOptions.model || DEFAULT_MODEL
  }

  protected endpoint(model: string) {
    return `wss://api.x.ai/v1/realtime?model=${encodeURIComponent(model)}`
  }

  protected encodeInputAudio(chunk: Buffer) {
    return chunk
  }

  get sampleRate() {
    return OUTPUT_SAMPLE_RATE
  }

  protected sessionConfig() {
    const { language, keyterms, reasoningEffort, replace, speed } =
      this.grokOptions
    return {
      model: this.model,
      instructions: this.options.systemPrompt,
      voice: this.grokOptions.voice || DEFAULT_VOICE,
      // The Micdrop client detects when the user speaks
      turn_detection: { type: null },
      ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: INPUT_SAMPLE_RATE },
          transcription: {
            ...(language ? { language_hint: language } : {}),
            ...(keyterms?.length ? { keyterms } : {}),
          },
        },
        output: {
          format: { type: 'audio/pcm', rate: OUTPUT_SAMPLE_RATE },
          ...(speed ? { speed } : {}),
        },
      },
      tools: [...this.functionTools(), ...(this.grokOptions.serverTools ?? [])],
      ...(replace ? { replace } : {}),
    }
  }

  /**
   * Has the model say the text with a forced message, which adds it to the
   * conversation as said by the assistant
   */
  protected speakText(text: string) {
    // The caller added it to the conversation already, a moment ago
    const held = this.heldMessages.indexOf(text)
    if (held !== -1) this.heldMessages.splice(held, 1)
    this.sendAnswerEvent({
      type: 'conversation.item.create',
      item: {
        type: 'force_message',
        role: 'assistant',
        interruptible: true,
        content: [{ type: 'output_text', text }],
      },
    })
  }

  protected injectMessage(role: 'user' | 'assistant' | 'system', text: string) {
    // Held until the model answers, unless it is told to say it meanwhile
    if (role === 'assistant') {
      this.heldMessages.push(text)
      return
    }
    super.injectMessage(role, text)
  }

  protected send(event: object): boolean {
    const { type, item } = event as {
      type?: string
      item?: {
        type?: string
        role?: string
        content?: Array<{ text?: string }>
      }
    }
    // A reconnection sends the whole conversation again, held messages
    // included, so they are no longer held
    if (
      type === 'conversation.item.create' &&
      item?.type === 'message' &&
      item.role === 'assistant'
    ) {
      const held = this.heldMessages.indexOf(item.content?.[0]?.text ?? '')
      if (held !== -1) this.heldMessages.splice(held, 1)
    }
    // The model reads the conversation when it answers, so what was held goes
    // out before
    if (
      this.heldMessages.length > 0 &&
      (type === 'response.create' || type === 'input_audio_buffer.commit')
    ) {
      const held = this.heldMessages
      this.heldMessages = []
      held.forEach((text) => super.injectMessage('assistant', text))
    }
    return super.send(event)
  }

  protected handleMessage(message: any) {
    switch (message?.type) {
      // Names of the beta of the OpenAI protocol, which the API may send
      case 'response.audio.delta':
        return super.handleMessage({
          ...message,
          type: 'response.output_audio.delta',
        })
      case 'response.audio_transcript.delta':
        return super.handleMessage({
          ...message,
          type: 'response.output_audio_transcript.delta',
        })
      case 'conversation.item.input_audio_transcription.completed':
        // Recorded once per turn, should the API send it again
        if (message.item_id) {
          if (this.transcribedItems.has(message.item_id)) return
          this.transcribedItems.add(message.item_id)
        }
        return super.handleMessage(message)
      default:
        return super.handleMessage(message)
    }
  }

  destroy() {
    super.destroy()
    this.heldMessages = []
    this.transcribedItems.clear()
  }
}
