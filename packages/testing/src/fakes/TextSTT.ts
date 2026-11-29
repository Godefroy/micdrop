import { STT } from '@micdrop/server'
import type { Readable } from 'node:stream'

/**
 * A speech to text that hears what the test says was said. Each turn gets the
 * next transcript of its queue once its audio ends, after `delay`.
 *
 * `TestCall.say()` fills the queue, a test driving the server itself calls
 * `queue()`.
 */
export class TextSTT extends STT {
  /** Time it takes to transcribe a turn, in ms */
  public delay: number
  /** Turns handed over so far */
  public turns = 0
  /** Fails its next turn instead of transcribing it */
  public failNext = false
  /** Never transcribes its next turn, like a provider that hangs */
  public hangNext = false
  private transcripts: string[] = []
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private isDestroyed = false

  constructor({ delay = 0 }: { delay?: number } = {}) {
    super()
    this.delay = delay
  }

  /** Gives the transcript of the next turn */
  queue(transcript: string) {
    this.transcripts.push(transcript)
  }

  transcribe(audioStream: Readable) {
    this.turns++
    audioStream.on('data', () => {})
    audioStream.on('end', () => {
      if (this.isDestroyed) return
      const transcript = this.transcripts.shift() ?? ''
      if (this.hangNext) {
        this.hangNext = false
        return
      }
      const fail = this.failNext
      this.failNext = false
      const timer = setTimeout(() => {
        this.timers.delete(timer)
        if (this.isDestroyed) return
        if (fail) this.emit('Failed', [])
        else this.emit('Transcript', transcript)
      }, this.delay)
      this.timers.add(timer)
    })
  }

  destroy() {
    this.isDestroyed = true
    this.timers.forEach(clearTimeout)
    this.timers.clear()
    super.destroy()
  }
}
