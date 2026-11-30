import { pcm16ToFloat32 } from '../audio'
import { DEFAULT_SAMPLE_RATE, TurnDetector } from '../types'
import { Turns } from './Turns'

/**
 * Turns detected by the client, which sends `StartSpeaking` and `StopSpeaking`
 * around each stretch of speech.
 *
 * Given a turn detector, a stretch that ends on an unfinished sentence leaves
 * the turn open, as the client recorder does with its own detector. This one
 * runs the detector for the clients that have nowhere to run it.
 */
export class ClientTurns extends Turns {
  readonly detectsOnServer = false

  // A turn is under way, spoken or held open by the detector
  private isOpen = false
  private isSpeaking = false
  private hasAudio = false
  // Bumped by everything that settles a pending close, so a verdict reached
  // on an earlier stretch of speech is dropped
  private closeRound = 0
  private holdTimer?: ReturnType<typeof setTimeout>

  constructor(
    private detector: TurnDetector | undefined,
    private maxWait: number
  ) {
    super()
  }

  command(type: 'StartSpeaking' | 'StopSpeaking') {
    if (type === 'StartSpeaking') this.startSpeaking()
    else this.stopSpeaking()
  }

  pushAudio(chunk: Buffer) {
    if (!this.isSpeaking) return
    this.hasAudio = true
    this.detector?.push(pcm16ToFloat32(chunk), DEFAULT_SAMPLE_RATE)
    this.emit('Audio', chunk)
  }

  reset() {
    this.cancelPendingClose()
    this.isOpen = false
    this.isSpeaking = false
  }

  destroy() {
    this.reset()
    super.destroy()
  }

  private startSpeaking() {
    this.cancelPendingClose()
    this.isSpeaking = true
    // The speaker picked their sentence back up, in the same turn
    if (this.isOpen) return
    this.isOpen = true
    this.hasAudio = false
    this.detector?.reset()
    this.emit('Start')
  }

  /** Ends the turn, unless the detector hears an unfinished sentence */
  private async stopSpeaking() {
    this.isSpeaking = false
    // Nothing to weigh: the server hands the turn back
    if (!this.isOpen || !this.hasAudio || !this.detector) {
      this.endTurn()
      return
    }

    const round = this.closeRound
    let complete = true
    try {
      ;({ complete } = await this.detector.predict())
      this.logger.debug(`Turn sounds ${complete ? 'finished' : 'unfinished'}`)
    } catch (error) {
      this.logger.warn('Turn detection failed, ending the turn', { error })
    }
    // The speaker started again, or muted, while it was thinking
    if (round !== this.closeRound) return
    if (complete) {
      this.endTurn()
      return
    }

    // Leave the turn open, and close it if the sentence never comes back.
    // Without the deadline, a detector that hears an unfinished sentence
    // where there is none leaves the call silent for good.
    this.logger.debug('Waiting for the rest of the sentence')
    this.emit('Hold')
    this.holdTimer = setTimeout(() => {
      this.holdTimer = undefined
      this.logger.debug('Nothing more came, answering')
      this.endTurn()
    }, this.maxWait)
  }

  private endTurn() {
    this.cancelPendingClose()
    this.isOpen = false
    this.emit('Stop')
  }

  private cancelPendingClose() {
    this.closeRound++
    if (!this.holdTimer) return
    clearTimeout(this.holdTimer)
    this.holdTimer = undefined
  }
}
