import type { Readable } from 'stream'
import type { Realtime } from '../realtime'
import { Pipeline, PipelineOptions } from './Pipeline'
import { readText } from './streams'

export interface RealtimePipelineOptions extends PipelineOptions {
  realtime: Realtime
}

/** Hands the turns to a speech to speech model, which hears and answers */
export class RealtimePipeline extends Pipeline {
  readonly agent: Realtime
  readonly answers = true

  constructor(options: RealtimePipelineOptions) {
    super(options)
    const realtime = options.realtime
    this.agent = realtime
    realtime.on('Audio', (audio) => this.emit('Audio', audio))
    if (options.partialMessages) {
      realtime.on('PartialMessage', (content) =>
        this.emit('PartialMessage', content)
      )
    }
    // The model answers on its own, so its turn ends with its transcript,
    // which comes in one piece
    realtime.on('Message', (message) => {
      if (message.role === 'user') this.classification.classify()
    })
  }

  get sampleRate(): number {
    return this.agent.sampleRate
  }

  /** The model answers the audio, with no transcript to wait for */
  get isTurnReady(): boolean {
    return true
  }

  startTurn(stream: Readable) {
    this.agent.startTurn(stream)
  }

  endTurn() {
    this.agent.endTurn()
  }

  discardTurn() {
    this.agent.discardTurn()
  }

  /** The model speaks its answer itself */
  protected async generateAnswer() {
    this.agent.respond()
  }

  /** The model reads the text in its own voice */
  protected async say(message: string | Readable) {
    const text = typeof message === 'string' ? message : await readText(message)
    if (!this.isDestroyed && text.trim() !== '') this.agent.say(text)
  }
}
