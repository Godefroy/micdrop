import {
  float32ToPcm16,
  MicdropVoice,
  SentenceTTS,
  voicesForLanguage,
} from '@micdrop/server'
import { existsSync } from 'fs'
import { downloadCatalogVoice, getHubToken, HubOptions } from './hub'
import { VOICE_EXTENSION } from './modelFiles'
import type { PhononLanguage, PhononQuant } from './protocol'
import { loadSynthesizer, Synthesizer, SynthesizerOptions } from './synthesizer'
import { PHONON_VOICES, PhononVoice, PhononVoiceName } from './voices'

/**
 * Local Gradium Phonon text to speech, running in the Node process through
 * its WebAssembly build, on a worker thread. Nothing leaves the machine and no
 * server has to be started next to it.
 *
 * Phonon is Gradium's on-device model, built on Kyutai's Pocket TTS. It
 * generates faster than real time on a single core and hands its audio over
 * by frames of 80 ms, so the first words of a sentence reach the client in a
 * fraction of a second.
 *
 * The model and the voices are downloaded from Hugging Face on first use.
 *
 * @see https://huggingface.co/collections/gradium/phonon
 */

export interface PhononTTSOptions {
  /**
   * A Hugging Face repo, `hf://owner/name` or `hf://owner/name@revision`, or
   * the path to a model folder laid out the same way. Phonon 31M in English
   * by default, see `PHONON_MODELS` for the others.
   */
  model?: string

  /**
   * A voice of the catalog, by name ("Easton") or id, a voice of the model
   * folder, or the path to a voice file (`.safetensors`). The model's own
   * voice by default. Phonon 4.5M takes no voice file: leave this out and
   * pick one of its built-in voices with `conditions: { voice_name }`.
   */
  voice?: PhononVoiceName | (string & {})

  /**
   * Language the text is normalized as before it is spoken, which decides
   * how numbers and symbols are read. Takes a locale ("fr-FR") as well.
   * The language of the catalog voice by default, else "en".
   */
  language?: PhononLanguage | (string & {})

  /**
   * Word rewrites run on the normalized text: "default" (numbers, currency,
   * emails, urls, abbreviations), "all" (those and phones, times, dates),
   * "none", or a comma separated list of rule names. They read English,
   * French, German, Spanish and Portuguese only.
   */
  rewrites?: string

  /**
   * Values for the conditioners the model's `config.json` lists, by name,
   * such as `{ padding_bonus: 0.5 }`.
   */
  conditions?: Record<string, number | string>

  /** Sampling temperature, 0.3 by default. */
  temperature?: number

  /** Sampling seed, so the same sentence comes out the same way. */
  seed?: number

  /** Weight precision of the flow transformer, "q8" by default. */
  quant?: PhononQuant

  /**
   * Hugging Face token, `HF_TOKEN` or the one `hf auth login` saved by
   * default. Every model but Phonon 31M is gated and needs one, once its
   * terms are accepted on its page.
   */
  hfToken?: string

  /** Hugging Face cache folder, `HF_HUB_CACHE` or `~/.cache/huggingface/hub`. */
  cacheDir?: string

  /** Synthesizes one word at startup, on by default. */
  warmup?: boolean
}

export interface PhononModel {
  /** The value to pass as `model`. */
  model: string
  languages: PhononLanguage[]
  license: string
  /** Its weights are downloaded with a Hugging Face token only. */
  gated: boolean
}

/**
 * The models Gradium publishes. They take the same options and voices, but
 * for Phonon 4.5M, which speaks its built-in voices only. Every model but
 * Phonon 31M is under CC BY-NC 4.0, for non commercial use only: a commercial
 * deployment needs a license from Gradium.
 */
export const PHONON_MODELS = {
  'phonon-31m-en': hubModel('phonon-31m-en', ['en'], 'Apache-2.0', false),
  'phonon-13.3m-en': hubModel('phonon-13.3m-en', ['en'], 'CC-BY-NC-4.0'),
  'phonon-6.8m-en': hubModel('phonon-6.8m-en', ['en'], 'CC-BY-NC-4.0'),
  // Nine built-in voices, picked with `conditions: { voice_name }`
  'phonon-4.5m-en-9voices': hubModel(
    'phonon-4.5m-en-9voices',
    ['en'],
    'CC-BY-NC-4.0'
  ),
  'phonon-40m-en': hubModel('phonon-40m-en', ['en'], 'CC-BY-NC-4.0'),
  'phonon-40m-fr': hubModel('phonon-40m-fr', ['fr'], 'CC-BY-NC-4.0'),
  'phonon-40m-de': hubModel('phonon-40m-de', ['de'], 'CC-BY-NC-4.0'),
  'phonon-40m-es': hubModel('phonon-40m-es', ['es'], 'CC-BY-NC-4.0'),
  'phonon-40m-pt': hubModel('phonon-40m-pt', ['pt'], 'CC-BY-NC-4.0'),
  'phonon-40m-it': hubModel('phonon-40m-it', ['it'], 'CC-BY-NC-4.0'),
  'phonon-40m-nl': hubModel('phonon-40m-nl', ['nl'], 'CC-BY-NC-4.0'),
  'phonon-40m-pl': hubModel('phonon-40m-pl', ['pl'], 'CC-BY-NC-4.0'),
  'phonon-40m-sv': hubModel('phonon-40m-sv', ['sv'], 'CC-BY-NC-4.0'),
  'phonon-40m-no': hubModel('phonon-40m-no', ['no'], 'CC-BY-NC-4.0'),
  'phonon-40m-fi': hubModel('phonon-40m-fi', ['fi'], 'CC-BY-NC-4.0'),
  'phonon-40m-ar': hubModel('phonon-40m-ar', ['ar'], 'CC-BY-NC-4.0'),
  'phonon-40m-hi': hubModel('phonon-40m-hi', ['hi'], 'CC-BY-NC-4.0'),
  'phonon-40m-ja': hubModel('phonon-40m-ja', ['ja'], 'CC-BY-NC-4.0'),
  'phonon-40m-ko': hubModel('phonon-40m-ko', ['ko'], 'CC-BY-NC-4.0'),
  'phonon-40m-multilingual': hubModel(
    'phonon-40m-multilingual',
    ['en', 'fr', 'de', 'es', 'pt'],
    'CC-BY-NC-4.0'
  ),
} satisfies Record<string, PhononModel>

// Pinned, so a model already in the cache loads without asking the Hub
const DEFAULT_MODEL =
  'hf://gradium/phonon-31m-en@541f5752bc3c79583068bb205bfda5eb39aaa08a'
const DEFAULT_LANGUAGE: PhononLanguage = 'en'
const DEFAULT_TEMPERATURE = 0.3
const LANGUAGES: PhononLanguage[] = [
  ...new Set(Object.values(PHONON_MODELS).flatMap((m) => m.languages)),
  'none',
]
// Rate of the model, until it is loaded and states its own
const DEFAULT_SAMPLE_RATE = 24000

export class PhononTTS extends SentenceTTS {
  /**
   * Lists the voices of the Phonon catalog, by the name the `voice` option
   * takes, with the locale each one was recorded in. Every voice works with
   * every model, which decides the languages it reads. `language` keeps the
   * voices recorded in it.
   */
  static async listVoices(
    options: { language?: string } = {}
  ): Promise<MicdropVoice[]> {
    const voices = (PHONON_VOICES as readonly PhononVoice[]).map((voice) => {
      // "characters" are English voices without a region of their own
      const [language, region] = voice.locale.split('-')
      const locale =
        voice.locale === 'characters'
          ? voice.language
          : region
            ? `${language}-${region.toUpperCase()}`
            : language
      return {
        id: voice.name,
        name: voice.name,
        languages: [locale],
        gender: voice.gender,
      }
    })
    return voicesForLanguage(voices, options.language)
  }

  private readonly catalogVoice?: PhononVoice
  private voicePath?: Promise<string | undefined>
  // The language is checked once, not again on each retry of a failed voice
  private languageChecked = false
  // The model states its rate once loaded, and the audio is sent at it
  private rate = DEFAULT_SAMPLE_RATE

  constructor(private readonly options: PhononTTSOptions = {}) {
    super()
    this.catalogVoice = options.voice ? findVoice(options.voice) : undefined
    // Fail at startup rather than on the first sentence of the call
    parseLanguage(this.getLanguage())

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
    return this.rate
  }

  protected async synthesize(
    text: string,
    signal: AbortSignal
  ): Promise<undefined> {
    const { synthesizer, voicePath } = await this.load()
    // The utterance may have been cancelled while the model was loading
    if (signal.aborted) return

    this.rate = synthesizer.sampleRate

    await synthesizer.generate({
      voicePath,
      text,
      temperature: this.options.temperature ?? DEFAULT_TEMPERATURE,
      seed: this.getSeed(),
      signal,
      // Stop generating what nobody is going to hear
      onAudio: (samples) => this.emitAudio(float32ToPcm16(samples)),
    })
  }

  /**
   * Speaks one short word to pay the first inference up front.
   *
   * It also registers the voice with the model, so the first sentence of the
   * call only pays for its own generation.
   */
  private async warmup(): Promise<void> {
    const { synthesizer, voicePath } = await this.load()
    await synthesizer.generate({
      voicePath,
      text: 'Hello.',
      temperature: this.options.temperature ?? DEFAULT_TEMPERATURE,
      seed: this.getSeed(),
      onAudio: () => true,
    })
  }

  private async load(): Promise<{
    synthesizer: Synthesizer
    voicePath?: string
  }> {
    const synthesizer = await loadSynthesizer(this.getSynthesizerOptions())
    if (!this.voicePath) {
      const voicePath = this.resolveVoicePath(synthesizer)
      this.voicePath = voicePath
      if (!this.languageChecked) {
        this.languageChecked = true
        this.checkLanguage(synthesizer)
      }
      // A failed download must not stick, the next sentence retries it
      voicePath.catch(() => {
        if (this.voicePath === voicePath) this.voicePath = undefined
      })
    }
    return { synthesizer, voicePath: await this.voicePath }
  }

  private async resolveVoicePath(
    synthesizer: Synthesizer
  ): Promise<string | undefined> {
    const { voices, defaultVoice } = synthesizer.files
    const voice = this.options.voice ?? defaultVoice
    // A model without voice files, such as Phonon 4.5M, speaks the voice its
    // `voice_name` condition picks, its default one when left out
    if (!voice) return

    if (voice.endsWith(VOICE_EXTENSION)) {
      if (!existsSync(voice)) {
        throw new Error(`Phonon voice not found: "${voice}"`)
      }
      return voice
    }
    if (voices[voice]) return voices[voice]
    if (this.catalogVoice) {
      return downloadCatalogVoice(this.catalogVoice.id, this.getHubOptions())
    }
    throw new Error(
      `Phonon voice "${voice}" is neither in the catalog nor in the model, ` +
        'see PHONON_VOICES'
    )
  }

  /** Warns when the model was not trained for the language of the call. */
  private checkLanguage(synthesizer: Synthesizer) {
    const language = parseLanguage(this.getLanguage())
    if (language === 'none' || !synthesizer.languages.length) return
    if (!synthesizer.languages.includes(language)) {
      this.logger.warn(
        'The model does not speak the language, pick another model in PHONON_MODELS',
        {
          language,
          languages: synthesizer.languages,
          model: phononModelForLanguage(language).model,
        }
      )
    }
  }

  private getLanguage(): string {
    return (
      this.options.language ?? this.catalogVoice?.language ?? DEFAULT_LANGUAGE
    )
  }

  private getSeed(): number {
    return this.options.seed ?? Math.floor(Math.random() * 2 ** 32)
  }

  private getHubOptions(): HubOptions {
    return {
      accessToken: this.options.hfToken ?? getHubToken(),
      cacheDir: this.options.cacheDir,
    }
  }

  private getSynthesizerOptions(): SynthesizerOptions {
    const { conditions } = this.options
    return {
      model: this.options.model ?? DEFAULT_MODEL,
      language: parseLanguage(this.getLanguage()),
      quant: this.options.quant,
      rewrites: this.options.rewrites,
      conditions:
        conditions &&
        Object.entries(conditions).map(([name, value]) => `${name}=${value}`),
      hub: this.getHubOptions(),
    }
  }
}

/**
 * The model of one language: Phonon 31M for English, free for commercial
 * use, else the 40M model trained for that language alone. Takes a locale
 * ("fr-FR") as well.
 */
export function phononModelForLanguage(language: string): PhononModel {
  const code = parseLanguage(language)
  if (code === 'none' || code === 'en') return PHONON_MODELS['phonon-31m-en']
  return PHONON_MODELS[`phonon-40m-${code}`]
}

function hubModel(
  name: string,
  languages: PhononLanguage[],
  license: string,
  gated = true
): PhononModel {
  return { model: `hf://gradium/${name}`, languages, license, gated }
}

/** A voice of the catalog, by name whatever its case, or by id. */
function findVoice(voice: string): PhononVoice | undefined {
  const name = voice.toLowerCase()
  return PHONON_VOICES.find(
    (entry) => entry.id === voice || entry.name.toLowerCase() === name
  )
}

/** Reads "fr", "fr-FR" or "fr_FR" as "fr". */
function parseLanguage(language: string): PhononLanguage {
  const code = language.toLowerCase().split(/[-_]/)[0] as PhononLanguage
  if (!LANGUAGES.includes(code)) {
    throw new Error(
      `Phonon does not speak "${language}", ` +
        `use one of ${LANGUAGES.join(', ')}`
    )
  }
  return code
}
