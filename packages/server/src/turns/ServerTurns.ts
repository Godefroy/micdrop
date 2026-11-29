import { AudioInput, MicRecorder, VADConfig } from '@micdrop/core'
import type { Logger } from '../Logger'
import { DEFAULT_SAMPLE_RATE, TurnDetector } from '../types'
import { Turns } from './Turns'

/**
 * Turns detected on the server from the audio received, with the recorder the
 * client runs on its microphone. A phone line needs it, since its audio comes
 * in one continuous stream.
 */
export class ServerTurns extends Turns {
  readonly detectsOnServer = true

  private input = new AudioInput()
  private recorder: MicRecorder
  // The recorder is being restarted or stopped, what it reports is dropped
  private isResetting = false

  constructor(
    vad: VADConfig,
    detector: TurnDetector | undefined,
    maxWait: number
  ) {
    super()
    const recorder = new MicRecorder(vad, detector, maxWait)
    this.recorder = recorder
    recorder.on('StartSpeaking', () => {
      if (this.isResetting) return
      this.logger.debug('Speech detected')
      this.emit('Start')
    })
    recorder.on('Chunk', (pcm) => {
      if (this.isResetting) return
      this.emit(
        'Audio',
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      )
    })
    recorder.on('StopSpeaking', () => {
      if (this.isResetting) return
      this.logger.debug('End of speech detected')
      this.emit('Stop')
    })
  }

  attachLogger(parent: Logger) {
    super.attachLogger(parent)
    this.recorder.attachLogger(this.logger)
  }

  start() {
    this.recorder.start(this.input).catch((error) => {
      this.logger.error('Turn detection failed to start', { error })
    })
  }

  /** The server hears the turns itself: a client sending them predates it */
  command() {}

  pushAudio(chunk: Buffer) {
    this.input.pushPcm16(
      new Int16Array(chunk.buffer, chunk.byteOffset, chunk.byteLength >> 1),
      DEFAULT_SAMPLE_RATE
    )
  }

  reset() {
    if (this.isResetting) return
    this.isResetting = true
    this.recorder.stop()
    this.input.reset()
    this.isResetting = false
    this.recorder.start(this.input).catch((error) => {
      this.logger.error('Turn detection failed to restart', { error })
    })
  }

  destroy() {
    this.isResetting = true
    this.recorder.stop()
    this.recorder.removeAllListeners()
    super.destroy()
  }
}
