import {
  float32ToPcm16,
  MicdropVoice,
  SentenceTTS,
  voicesForLanguage,
} from '@micdrop/server'
import { existsSync } from 'fs'
import { join } from 'path'
import { cloneVoice, NeuTTSVoiceSample } from './clone'
import { getHubToken, ModelSource } from './hub'
import type { NeuTTSLanguage, NeuTTSLocale, VoiceFile } from './protocol'
import { loadSynthesizer, Synthesizer } from './synthesizer'
import { baseLanguage, parseLanguage, splitText } from './text'
import { NEUTTS_VOICES, NeuTTSVoice, NeuTTSVoiceName } from './voices'

/**
 * Local NeuTTS Mini 1 text to speech, running in the Node process through its
 * native library, on a worker thread. Nothing leaves the machine and no server
 * has to be started next to it.
 *
 * NeuTTS Mini 1 is a 37 million parameter model from Neuphonic. It speaks nine
 * languages, clones a voice from a few seconds of audio, and streams its audio
 * while it generates.
 *
 * The runtime is downloaded from PyPI and the model from Hugging Face on
 * first use.
 *
 * @see https://github.com/neuphonic/neutts
 */

export interface NeuTTSOptions {
  /**
   * A stock voice by name ("camille"), or a recording to clone. The first
   * voice of the language by default.
   */
  voice?: NeuTTSVoiceName | (string & {}) | NeuTTSVoiceSample

  /**
   * Language of the text, which also decides how numbers, dates and symbols
   * are read. Takes a locale ("fr-FR") as well, and "en-GB" reads them the
   * British way. The language of the voice by default, else "en".
   */
  language?: NeuTTSLocale | (string & {})

  /** Sampling seed, so the same sentence comes out the same way. */
  seed?: number

  /** CPU threads, chosen by the runtime by default. */
  threads?: number

  /**
   * Hugging Face token of an account that accepted the terms of the model,
   * `HF_TOKEN` or the one `hf auth login` saved by default.
   */
  hfToken?: string

  /** Hugging Face cache folder, `HF_HUB_CACHE` or `~/.cache/huggingface/hub`. */
  cacheDir?: string

  /** Folder holding the model files, instead of downloading them. */
  modelDir?: string

  /** Folder holding the NeuTTS runtime, instead of downloading it. */
  runtimeDir?: string

  /** Synthesizes one word at startup, on by default. */
  warmup?: boolean
}

const SAMPLE_RATE = 24000
const VOICE_EXTENSION = '.mtv'

export class NeuTTS extends SentenceTTS {
  /**
   * Lists the stock voices, by the name the `voice` option takes. `language`
   * keeps the voices recorded in it.
   */
  static async listVoices(
    options: { language?: string } = {}
  ): Promise<MicdropVoice[]> {
    return voicesForLanguage(
      NEUTTS_VOICES.map(({ name, language, gender }) => ({
        id: name,
        name: name[0].toUpperCase() + name.slice(1),
        languages: [language],
        gender,
      })),
      options.language
    )
  }

  private readonly language: NeuTTSLocale
  private readonly stockVoice?: NeuTTSVoice
  private voice?: Promise<VoiceFile>

  constructor(private readonly options: NeuTTSOptions = {}) {
    super()
    // Fail at startup rather than on the first sentence of the call
    const { voice } = options
    if (typeof voice === 'string') this.stockVoice = findVoice(voice)
    const spoken =
      options.language ??
      (typeof voice === 'object' ? voice.language : undefined) ??
      this.stockVoice?.language ??
      'en'
    this.language = parseLanguage(spoken)
    if (typeof voice === 'object') {
      if (voice.language) parseLanguage(voice.language)
      if (!voice.transcript.trim()) {
        throw new Error('NeuTTS needs the transcript of the voice to clone')
      }
    } else {
      this.stockVoice ??= defaultVoice(baseLanguage(this.language))
    }

    this.load().catch((error) => {
      this.logger.error('Failed to load model', { error })
    })
    if (options.warmup !== false) {
      this.warmup()
        .then(() => this.logger.debug('Model warmed up'))
        .catch(() => {})
    }
  }

  get sampleRate() {
    return SAMPLE_RATE
  }

  protected async synthesize(
    text: string,
    signal: AbortSignal
  ): Promise<undefined> {
    const { synthesizer, voice } = await this.load()
    for (const part of splitText(text, this.language)) {
      // The utterance may have been cancelled while the model was loading
      if (signal.aborted) return
      await synthesizer.generate({
        voice,
        text: part,
        language: this.language,
        seed: this.getSeed(),
        signal,
        onAudio: (samples) => this.emitAudio(float32ToPcm16(samples)),
      })
    }
  }

  /** Speaks one word, which opens the voice and pays the first inference. */
  private async warmup(): Promise<void> {
    const { synthesizer, voice } = await this.load()
    await synthesizer.generate({
      voice,
      text: 'OK.',
      language: this.language,
      seed: this.getSeed(),
      onAudio: () => true,
    })
  }

  private async load(): Promise<{
    synthesizer: Synthesizer
    voice: VoiceFile
  }> {
    const synthesizer = await loadSynthesizer({
      model: this.getModelSource(),
      runtimeDir: this.options.runtimeDir,
      japanese: this.speaksJapanese(),
      threads: this.options.threads,
    })
    if (!this.voice) {
      const voice = this.resolveVoice(synthesizer)
      this.voice = voice
      // A failure must not stick, the next sentence tries again
      voice.catch(() => {
        if (this.voice === voice) this.voice = undefined
      })
    }
    return { synthesizer, voice: await this.voice }
  }

  private async resolveVoice(synthesizer: Synthesizer): Promise<VoiceFile> {
    const { voice } = this.options
    if (typeof voice !== 'object') {
      const { name, transcript, language } = this.stockVoice!
      const { voicesDir } = synthesizer.runtime
      return {
        path: join(voicesDir, `${name}${VOICE_EXTENSION}`),
        transcript,
        language,
      }
    }

    const { path, transcript } = voice
    const language = this.getSampleLanguage(voice)
    if (!existsSync(path)) throw new Error(`NeuTTS voice not found: "${path}"`)
    if (path.endsWith(VOICE_EXTENSION)) return { path, transcript, language }

    const clone = await cloneVoice(
      synthesizer,
      path,
      transcript,
      language,
      this.getModelSource()
    )
    if (clone.warnings.length) {
      this.logger.warn('The recording could make a better voice', {
        path,
        warnings: clone.warnings,
      })
    }
    return clone.voice
  }

  private getSampleLanguage(voice: NeuTTSVoiceSample): NeuTTSLanguage {
    return baseLanguage(
      voice.language ? parseLanguage(voice.language) : this.language
    )
  }

  /** The dictionary reads the text, and the transcript of the voice. */
  private speaksJapanese(): boolean {
    const { voice } = this.options
    const recorded =
      typeof voice === 'object'
        ? this.getSampleLanguage(voice)
        : this.stockVoice?.language
    return this.language === 'ja' || recorded === 'ja'
  }

  private getSeed(): number {
    return this.options.seed ?? Math.floor(Math.random() * 2 ** 32)
  }

  private getModelSource(): ModelSource {
    return {
      modelDir: this.options.modelDir,
      cacheDir: this.options.cacheDir,
      accessToken: this.options.hfToken ?? getHubToken(),
    }
  }
}

/** A stock voice, by name whatever its case. */
function findVoice(voice: string): NeuTTSVoice {
  const found = NEUTTS_VOICES.find(({ name }) => name === voice.toLowerCase())
  if (!found) {
    throw new Error(
      `NeuTTS has no voice "${voice}", see NEUTTS_VOICES, ` +
        'or pass a recording to clone as { path, transcript }'
    )
  }
  return found
}

function defaultVoice(language: NeuTTSLanguage): NeuTTSVoice {
  return NEUTTS_VOICES.find((voice) => voice.language === language)!
}
