/**
 * Types of the Speechmatics Realtime API
 *
 * @see https://docs.speechmatics.com/api-ref/realtime-transcription-websocket
 */

/**
 * Region of the endpoint. `global` routes the session to any region, so a
 * call that has to stay in Europe uses `eu`.
 *
 * @see https://docs.speechmatics.com/get-started/authentication#supported-endpoints
 */
export type SpeechmaticsRegion = 'eu' | 'us' | 'au' | 'global'

/**
 * Model transcribing the speech.
 *
 * - `standard`: the cheapest of the per-language models
 * - `enhanced`: the most accurate of the per-language models
 * - `melia-1` and `oak-1`: multilingual models, which take `language: 'multi'`
 *
 * @see https://docs.speechmatics.com/speech-to-text/models
 */
export type SpeechmaticsModel =
  'standard' | 'enhanced' | 'melia-1' | 'oak-1' | (string & {})

/**
 * Language of the speech, as an ISO 639-1 code, a bilingual pack such as
 * `cmn_en`, or `multi` for the multilingual models.
 *
 * @see https://docs.speechmatics.com/speech-to-text/languages
 */
export type SpeechmaticsLanguage =
  | 'multi'
  | 'ar'
  | 'ba'
  | 'eu'
  | 'be'
  | 'bn'
  | 'bg'
  | 'yue'
  | 'ca'
  | 'hr'
  | 'cs'
  | 'da'
  | 'nl'
  | 'en'
  | 'eo'
  | 'et'
  | 'fi'
  | 'fr'
  | 'gl'
  | 'de'
  | 'el'
  | 'he'
  | 'hi'
  | 'hu'
  | 'id'
  | 'ia'
  | 'ga'
  | 'it'
  | 'ja'
  | 'ko'
  | 'lv'
  | 'lt'
  | 'ms'
  | 'mt'
  | 'cmn'
  | 'mr'
  | 'mn'
  | 'no'
  | 'fa'
  | 'pl'
  | 'pt'
  | 'ro'
  | 'ru'
  | 'sk'
  | 'sl'
  | 'es'
  | 'sw'
  | 'sv'
  | 'tl'
  | 'ta'
  | 'th'
  | 'tr'
  | 'uk'
  | 'ur'
  | 'ug'
  | 'vi'
  | 'cy'
  | 'ar_en'
  | 'cmn_en'
  | 'cmn_en_ms_ta'
  | 'en_ms'
  | 'en_ta'
  | (string & {})

/**
 * Settings of the transcription, sent with `StartRecognition`.
 *
 * `language`, `model` and `max_delay` have options of their own in
 * `SpeechmaticsSTTOptions`, this object overrides them.
 */
export interface SpeechmaticsTranscriptionConfig {
  language: SpeechmaticsLanguage
  /** Languages to expect, for the multilingual models only */
  language_hints: string[]
  model: SpeechmaticsModel
  /**
   * Specialized vocabulary, such as `finance` or `medical`. `bilingual-en`
   * with `language: 'es'` transcribes Spanish mixed with English.
   */
  domain: string
  /** Spelling of the output, such as `en-GB` or `en-US` */
  output_locale: string
  /** Words to recognize, 20,000 at most */
  additional_vocab: Array<string | { content: string; sounds_like?: string[] }>
  diarization: 'none' | 'speaker' | 'channel' | 'channel_and_speaker'
  speaker_diarization_config: {
    max_speakers: number
    prefer_current_speaker: boolean
    speaker_sensitivity: number
  }
  /**
   * Longest delay before a word is final, from 0.7 to 4 seconds. Refused by
   * the multilingual models.
   */
  max_delay: number
  max_delay_mode: 'flexible' | 'fixed'
  /** Partial transcripts, which `SpeechmaticsSTT` does not read */
  enable_partials: boolean
  /** Writes numbers, dates and amounts in their written form */
  enable_entities: boolean
  punctuation_overrides: {
    permitted_marks: string[] | 'all'
    sensitivity: number
  }
  /**
   * Ends an utterance after this much silence, from 0 to 2 seconds, 0 being
   * off. The Micdrop turns end each utterance already, so it is off by
   * default.
   */
  conversation_config: {
    end_of_utterance_silence_trigger: number
  }
  audio_filtering_config: {
    /** Drops the speech quieter than this, from 0 to 100 */
    volume_threshold: number
  }
  transcript_filtering_config: {
    remove_disfluencies: boolean
    replacements: Array<{ from: string; to: string }>
  }
}

/** First message of a session */
export interface SpeechmaticsStartRecognition {
  message: 'StartRecognition'
  audio_format: {
    type: 'raw'
    encoding: 'pcm_s16le' | 'pcm_f32le' | 'mulaw'
    sample_rate: number
  }
  transcription_config: Partial<SpeechmaticsTranscriptionConfig>
}

/** Words of a transcript, the fields read here */
export interface SpeechmaticsResult {
  type: 'word' | 'punctuation' | 'entity'
  start_time: number
  end_time: number
  attaches_to?: 'next' | 'previous' | 'none' | 'both'
  is_eos?: boolean
  alternatives?: Array<{ content: string; confidence: number }>
}

/** Messages the server sends, the fields read here */
export type SpeechmaticsMessage =
  | {
      message: 'RecognitionStarted'
      id?: string
      language_pack_info?: { word_delimiter?: string }
    }
  | { message: 'AudioAdded'; seq_no: number }
  | {
      message: 'AddTranscript' | 'AddPartialTranscript'
      metadata: { transcript: string; start_time: number; end_time: number }
      results?: SpeechmaticsResult[]
      forced?: boolean
    }
  | {
      message: 'EndOfUtterance'
      metadata?: { start_time: number; end_time: number }
      forced?: boolean
    }
  | { message: 'EndOfTranscript' }
  | {
      message: 'Info' | 'Warning' | 'Error'
      type: string
      reason: string
      code?: number
    }
