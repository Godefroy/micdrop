import { EventEmitter } from 'eventemitter3'
import type { Readable } from 'stream'
import type { Agent } from '../agent'
import type { Classifier } from '../classifier'
import { Logger } from '../Logger'
import { MetricsCollector } from '../metrics/MetricsCollector'
import {
  type MicdropClassifierOptions,
  TurnClassification,
} from './TurnClassification'

export interface PipelineEvents {
  /** Voice of the assistant, in PCM16 mono at `sampleRate` */
  Audio: [Buffer]
  /** The answer as written so far, when partial messages are on */
  PartialMessage: [string]
  /** A transcript of the user, already added to the conversation */
  Transcript: [string]
  /** Nothing will be said, so the client can stop waiting for an answer */
  SkipAnswer: []
  /** Another agent took over the call, from the first one given */
  Handoff: [Agent<any, any>, Agent<any, any>]
}

export interface PipelineOptions {
  classifier?: Classifier<any, any>
  classifierOptions?: MicdropClassifierOptions
  /** Emits `PartialMessage` while an answer is written */
  partialMessages?: boolean
}

/**
 * Hears the turns of the user, answers them and speaks, for `MicdropServer`.
 *
 * One pipeline chains an STT, an agent and a TTS, the other hands everything
 * to a realtime model. The server detects the turns and talks to the far end,
 * the pipeline does the rest the same way for both.
 */
export abstract class Pipeline extends EventEmitter<PipelineEvents> {
  public logger?: Logger

  /** Holds the conversation, and answers when something generates answers */
  abstract readonly agent: Agent

  /** Whether answers are generated, rather than left to the application */
  abstract readonly answers: boolean

  /**
   * Rate of the assistant voice, in Hz. Read with every chunk, since a
   * FallbackTTS can move on to a provider speaking at another one.
   */
  abstract get sampleRate(): number

  /** Whether the turn that just ended can be answered now */
  abstract get isTurnReady(): boolean

  /** Times the turns, which the server and the pipeline both mark */
  readonly metrics = new MetricsCollector({ voiced: false, spontaneous: false })

  protected classification: TurnClassification
  protected isDestroyed = false

  // Answers and speeches, one at a time, dropped by a cancel
  private queue: Array<() => Promise<void>> = []
  private isProcessingQueue = false

  constructor(options: PipelineOptions) {
    super()
    this.classification = new TurnClassification(
      options.classifier,
      options.classifierOptions ?? {},
      () => this.agent.conversation,
      (...message) => this.log(...message)
    )
  }

  /** Opens a turn of the user, whose audio comes through the stream */
  abstract startTurn(stream: Readable): void

  /** Closes the turn of the user, which has it answered */
  abstract endTurn(): void

  /** Drops the turn under way, without answering it */
  discardTurn() {}

  /** The turn that just ended carried no speech, and goes unanswered */
  dropEmptyTurn() {}

  /**
   * Stops waiting for what the turns already ended still have to deliver, a
   * transcript that never came for instance
   */
  forgetPendingTranscripts() {}

  /** Generates an answer to the conversation and speaks it */
  protected abstract generateAnswer(): Promise<void>

  /** Speaks a text, or a text stream */
  protected abstract say(message: string | Readable): Promise<void>

  /** Stops what is being spoken */
  protected stopSpeaking() {}

  answer() {
    // The answer waits in the queue behind the classification of its turn, so
    // a cancel meanwhile, which empties the queue, drops it
    if (this.classification.waitsBeforeAnswer) {
      this.enqueue(() => this.classification.wait())
    }
    this.enqueue(() => this.generateAnswer())
  }

  speak(message: string | Readable) {
    this.enqueue(() => this.say(message))
  }

  cancel() {
    this.classification.cancel()
    this.stopSpeaking()
    this.agent.cancel()
    this.queue = []
  }

  /** Whether an answer or a speech is waiting or under way */
  get isBusy(): boolean {
    return this.isProcessingQueue || this.queue.length > 0
  }

  destroy() {
    this.isDestroyed = true
    this.queue = []
    this.agent.destroy()
    this.destroyComponents()
    this.classification.destroy()
    this.metrics.destroy()
    this.removeAllListeners()
  }

  /** Releases what the pipeline chains, besides the agent and classifier */
  protected destroyComponents() {}

  protected log(...message: any[]) {
    this.logger?.log(...message)
  }

  private enqueue(operation: () => Promise<void>) {
    this.queue.push(operation)
    this.processQueue()
  }

  private async processQueue() {
    if (this.isProcessingQueue) return
    this.isProcessingQueue = true
    while (this.queue.length > 0) {
      const operation = this.queue.shift()
      if (!operation || this.isDestroyed) continue
      try {
        await operation()
      } catch (error) {
        this.log('Error processing queued operation:', error)
      }
    }
    this.isProcessingQueue = false
  }
}
