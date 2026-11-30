import type { Readable } from 'stream'
import type { Logger } from '../Logger'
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
    // The model speaks every answer, and can speak on its own after a tool
    this.metrics.options = { voiced: true, spontaneous: true }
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
      else if (message.role === 'assistant') {
        this.metrics.answerEnd(this.metrics.turn)
      }
    })
    realtime.on('SkipAnswer', () => this.metrics.skip(this.metrics.turn))
  }

  protected attachComponentLoggers(parent: Logger) {
    this.agent.attachLogger(parent)
  }

  get sampleRate(): number {
    return this.agent.sampleRate
  }

  /** The model answers on its own, after a tool for instance */
  get isBusy(): boolean {
    return super.isBusy || this.agent.isAnswering
  }

  /** The model answers the audio, with no transcript to wait for */
  get isTurnReady(): boolean {
    return true
  }

  startTurn(stream: Readable) {
    this.agent.startTurn(stream)
  }

  endTurn() {
    // The model answers as soon as the turn closes
    this.metrics.answerStart(true)
    this.agent.endTurn()
  }

  discardTurn() {
    this.agent.discardTurn()
  }

  /** The model speaks its answer itself */
  protected async generateAnswer() {
    this.metrics.answerStart(true)
    this.agent.respond()
  }

  /** The model reads the text in its own voice */
  protected async say(message: string | Readable) {
    const text = typeof message === 'string' ? message : await readText(message)
    if (this.isDestroyed || text.trim() === '') return
    // The text is known whole, only its voice is to come
    const turn = this.metrics.answerStart(false)
    this.metrics.answerEnd(turn)
    this.agent.say(text)
  }
}
