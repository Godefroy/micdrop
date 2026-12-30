import { pcm16ToFloat32, STT } from '@micdrop/server'
import { Readable } from 'stream'
import {
  findModel,
  resolveLanguage,
  TINYASR_MODELS,
  TinyAsrModelName,
} from './models'
import { loadTranscriber, TranscriberOptions } from './transcriber'

/**
 * Local TinyASR speech to text, running in the Node process through the
 * WebAssembly build of tinyasr. Nothing leaves the machine and no server has
 * to be started next to it.
 *
 * Each model is a 30 to 38 MB download holding a few languages. Micdrop hands
 * over one utterance at a time, already cut by the voice activity detection
 * of the client, so the audio is transcribed in one pass when the stream
 * ends. On a recent laptop a three second sentence comes back in around
 * 150 ms.
 *
 * @see https://github.com/dkaraush/tinyasr
 */

export interface TinyAsrSTTOptions {
  /**
   * Spoken language, as a code the models know ("en", "fr", "zh-Hant") or a
   * regional one ("pt-BR"). TinyASR transcribes one language per call and
   * never guesses it.
   */
  language?: string

  /**
   * The model to load. Left out, it is the one holding the language. Set it
   * to transcribe English with the model of another language already loaded
   * ("en-es-it-pt").
   */
  model?: TinyAsrModelName

  /**
   * Beam width of the decoding, 4 by default. 1 is around a fifth faster and
   * makes a few more mistakes.
   */
  beam?: number

  /**
   * Words the model would otherwise misspell: names of people, places and
   * products.
   */
  keyterms?: string[]

  /** Where the model is downloaded, defaults to the Hugging Face cache. */
  cacheDir?: string
}

const DEFAULT_LANGUAGE = 'en'
const DEFAULT_BEAM = 4

export class TinyAsrSTT extends STT {
  private readonly model: TinyAsrModelName
  private generation = 0 // Bumped by destroy() to drop work in flight
  // Settles once the latest utterance has been emitted. Each utterance waits
  // for the previous one, so the transcripts leave in the order they were
  // spoken.
  private emitted: Promise<void> = Promise.resolve()

  constructor(private readonly options: TinyAsrSTTOptions = {}) {
    super()
    this.model = resolveModel(options)
    const { beam } = options
    if (beam !== undefined && !(Number.isInteger(beam) && beam >= 1)) {
      throw new Error(
        `TinyAsrSTT: beam must be a whole number from 1, got ${beam}`
      )
    }

    // Start loading now rather than on the first sentence. The promise is not
    // kept: a failed load leaves the shared cache, and the next utterance
    // loads again instead of failing forever on this rejection.
    loadTranscriber(this.getTranscriberOptions()).catch((error) => {
      this.logger.error('Failed to load model', { error })
    })
  }

  transcribe(audioStream: Readable) {
    const generation = this.generation
    const chunks: Buffer[] = []

    audioStream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
    })

    audioStream.on('error', (error) => {
      this.logger.warn('Error in audio stream', { error })
    })

    audioStream.on('end', () => {
      if (generation !== this.generation) return
      const outcome = this.process(chunks)
      this.emitted = this.emitted
        .then(() => outcome)
        .then((emitOutcome) => {
          if (generation === this.generation) emitOutcome()
        })
        .catch((error) => {
          this.logger.error('Error emitting transcript', { error })
        })
    })
  }

  destroy() {
    // The model stays in the shared cache, only this call stops using it
    this.generation++
    super.destroy()
  }

  /**
   * Transcribes one utterance, resolving with the function that emits its
   * outcome. It never rejects, a failure is emitted as Failed.
   */
  private async process(chunks: Buffer[]): Promise<() => void> {
    try {
      const transcript = await this.run(Buffer.concat(chunks))
      return () => {
        this.logger.debug('Transcript', { text: transcript })
        this.emit('Transcript', transcript)
      }
    } catch (error) {
      return () => {
        this.logger.error('Transcription error', { error })
        this.emit('Failed', chunks)
      }
    }
  }

  private async run(audio: Buffer): Promise<string> {
    const transcriber = await loadTranscriber(this.getTranscriberOptions())
    const wanted = this.options.language ?? DEFAULT_LANGUAGE
    const language = resolveLanguage(wanted, transcriber.languages)
    if (!language) {
      throw new Error(
        `TinyASR model "${this.model}" has no language "${wanted}", ` +
          `it has ${transcriber.languages.join(', ')}`
      )
    }

    return transcriber.transcribe({
      samples: pcm16ToFloat32(audio),
      language,
      beam: this.options.beam ?? DEFAULT_BEAM,
      keyterms: this.options.keyterms?.join(', ') || undefined,
    })
  }

  private getTranscriberOptions(): TranscriberOptions {
    return { model: this.model, cacheDir: this.options.cacheDir }
  }
}

/** The model named in the options, else the one holding their language. */
function resolveModel(options: TinyAsrSTTOptions): TinyAsrModelName {
  if (options.model !== undefined) {
    if (!(options.model in TINYASR_MODELS)) {
      throw new Error(
        `TinyAsrSTT: unknown model "${options.model}", ` +
          `expected one of ${Object.keys(TINYASR_MODELS).join(', ')}`
      )
    }
    return options.model
  }
  const language = options.language ?? DEFAULT_LANGUAGE
  const model = findModel(language)
  if (!model) {
    throw new Error(`TinyAsrSTT: no model for the language "${language}"`)
  }
  return model
}
