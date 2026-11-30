import { SentenceTTS } from '@micdrop/server'
import { sleep } from '../wait'

/**
 * A text to speech that speaks silence, one short chunk per word, so a call
 * runs its whole voiced path without a voice provider. It records the
 * sentences it was given.
 */
export class TextTTS extends SentenceTTS {
  /** Sentences given to speak, in order */
  public sentences: string[] = []
  /** Time each word takes to synthesize, in ms */
  public wordDelay: number
  /** Duration of the voice of each word, in ms, a single sample at 0 */
  public wordDuration: number
  /** Fails its next sentence, like a provider refusing the request */
  public failNext = false
  /** Never returns its next sentence, like a provider that hangs */
  public hangNext = false

  constructor({
    wordDelay = 0,
    wordDuration = 0,
  }: { wordDelay?: number; wordDuration?: number } = {}) {
    super()
    this.wordDelay = wordDelay
    this.wordDuration = wordDuration
  }

  protected async synthesize(text: string, signal: AbortSignal) {
    this.sentences.push(text)
    if (this.failNext) {
      this.failNext = false
      throw new Error('The voice provider refused the request')
    }
    if (this.hangNext) {
      this.hangNext = false
      await new Promise<never>(() => {})
    }
    const bytes = Math.max(
      2,
      Math.round((this.sampleRate * this.wordDuration) / 1000) * 2
    )
    for (const _word of text.split(/\s+/).filter(Boolean)) {
      if (this.wordDelay > 0) await sleep(this.wordDelay)
      if (signal.aborted) return undefined
      if (!this.emitAudio(Buffer.alloc(bytes))) return undefined
    }
    return undefined
  }
}
