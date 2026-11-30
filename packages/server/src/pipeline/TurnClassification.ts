import { type Classifier, turnInput } from '../classifier'
import type { Logger } from '../Logger'
import type { MicdropConversation } from '../types'

/** How long an answer waits for the classification of its turn, by default */
const DEFAULT_CLASSIFICATION_MAX_WAIT = 1000 // ms

export interface MicdropClassifierOptions {
  /**
   * Sends every classification to the client, which emits it as
   * `Classification`.
   *
   * Off by default, since a result can hold what the user should not see, a
   * manipulation score for instance.
   */
  sendToClient?: boolean

  /**
   * Holds each answer until the classification of its turn is done, so the
   * agent can read it in `onBeforeAnswer`. Off by default: the answer starts
   * right away and the classification runs next to it.
   */
  waitBeforeAnswer?: boolean

  /**
   * How long `waitBeforeAnswer` holds an answer, 1000 ms by default. A
   * classification that takes longer lets the answer go without it.
   */
  maxWait?: number

  /**
   * How many turns of the user before this one the input holds, with the
   * answers that followed them. 1 by default: the turn before, its answer,
   * and this turn.
   */
  history?: number
}

/** Classifies the turns of the user as they end, for a pipeline */
export class TurnClassification {
  constructor(
    private classifier: Classifier<any, any> | undefined,
    private options: MicdropClassifierOptions,
    private conversation: () => MicdropConversation,
    private logger: () => Logger
  ) {}

  /** Logs the classifier under the call */
  attachLogger(parent: Logger) {
    this.classifier?.attachLogger?.(parent)
  }

  /** Whether each answer waits for the classification of its turn */
  get waitsBeforeAnswer(): boolean {
    return !!this.classifier && !!this.options.waitBeforeAnswer
  }

  /**
   * Classifies the turn that just ended, with the one before, and keeps the
   * result in the metadata of its last message
   */
  classify() {
    const classifier = this.classifier
    if (!classifier) return
    const { input, message } = turnInput(
      this.conversation(),
      this.options.history
    )
    if (!message || input.turn.trim() === '') return
    classifier.classify(input).then((classification) => {
      if (!classification) return
      message.metadata = { ...message.metadata, classification }
    })
  }

  /** Waits for the classification in progress, never longer than its limit */
  async wait() {
    const pending = this.classifier?.pending
    if (!pending) return
    const limit = this.options.maxWait ?? DEFAULT_CLASSIFICATION_MAX_WAIT
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        this.logger().warn('Classification too slow, answering without it', {
          maxWaitMs: limit,
        })
        resolve()
      }, limit)
    })
    await Promise.race([pending, timeout])
    clearTimeout(timer)
  }

  /** The user speaks again: the turn goes on, and is classified again whole */
  cancel() {
    this.classifier?.cancel()
  }

  destroy() {
    this.classifier?.destroy()
  }
}
