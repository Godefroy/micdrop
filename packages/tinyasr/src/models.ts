/**
 * The TinyASR models, each one a 30 to 38 MB file holding a few languages.
 *
 * The codes are the ones the model files name. A language written several
 * ways has one code per way ("zh-Hans", "zh-Hant"), and the first one is what
 * its plain code ("zh") stands for.
 *
 * English is listed for `en-ru-uk` alone, the model the authors benchmark it
 * on. The other models still write the English words said inside their
 * speech.
 */
export const TINYASR_MODELS = {
  'en-ru-uk': ['en', 'ru', 'uk'],
  'en-es-it-pt': ['es', 'it', 'pt'],
  'fr-de': ['fr', 'de'],
  'nl-sv-no-da-is-af': [
    'nl',
    'sv',
    'no-Bokmål',
    'no-Nynorsk',
    'da',
    'is',
    'af',
  ],
  'pl-cs-sk': ['pl', 'cs', 'sk'],
  'bg-sr-hr-bs-sl-mk': ['bg', 'sr', 'sr_latn', 'hr', 'bs', 'sl', 'mk'],
  'hu-fi-et': ['hu', 'fi', 'et'],
  'ro-sq': ['ro', 'sq'],
  'lt-lv': ['lt', 'lv'],
  el: ['el'],
  be: ['be'],
  'tr-az': ['tr', 'az'],
  ar: [
    'ar',
    'ar-EG',
    'ar-Levantine',
    'ar-Gulf',
    'ar-IQ',
    'ar-MA',
    'ar-DZ',
    'ar-TN',
    'ar-LY',
    'ar-SD',
    'ar-YE',
    'ar-MR',
  ],
  he: ['he'],
  fa: ['fa'],
  ku: ['ku-Kurmanji', 'ku-Sorani'],
  'hi-mr-ur': ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'],
  bn: ['bn'],
  'gu-bn-pa-si-or-as': ['gu', 'bn', 'pa', 'si', 'or', 'as'],
  'ta-te-kn-ml': ['ta', 'te', 'kn', 'ml'],
  zh: ['zh-Hans', 'zh-Hant'],
  yue: ['yue'],
  ja: ['ja', 'ja-Hira', 'ja-Kana'],
  ko: ['ko'],
  vi: ['vi'],
  'th-lo': ['th', 'lo'],
  'id-ms': ['id', 'ms'],
  my: ['my'],
  'en-km': ['km'],
  uz: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'],
  'kk-ky': ['kk', 'ky'],
  'tt-ba': ['tt', 'ba'],
  tg: ['tg'],
  tk: ['tk'],
  mn: ['mn'],
  'ka-hy': ['ka', 'hy'],
  am: ['am'],
} as const satisfies Record<string, readonly string[]>

export type TinyAsrModelName = keyof typeof TINYASR_MODELS

/** Codes in common use that the models name another way. */
const ALIASES: Record<string, string> = {
  nb: 'no-bokmål',
  nn: 'no-nynorsk',
  kmr: 'ku-kurmanji',
  ckb: 'ku-sorani',
  'zh-cn': 'zh-hans',
  'zh-sg': 'zh-hans',
  'zh-tw': 'zh-hant',
  'zh-hk': 'zh-hant',
  'zh-mo': 'zh-hant',
}

/** "sr_Latn" and "SR-latn" compare equal, and aliases become model codes. */
function normalize(code: string): string {
  const normalized = code.trim().toLowerCase().replace(/_/g, '-')
  return ALIASES[normalized] ?? normalized
}

/** "pt-BR" speaks "pt". */
function baseOf(code: string): string {
  return code.split('-')[0]
}

/**
 * The code of the model a language is recognized as, among the codes the
 * model has, or nothing when it has none for it.
 *
 * The exact code wins ("zh-Hant"). Otherwise the language alone counts, and
 * its first code is taken: "zh" and "zh-MY" give "zh-Hans", "pt-BR" gives
 * "pt".
 */
export function resolveLanguage(
  language: string,
  modelLanguages: readonly string[]
): string | undefined {
  const wanted = normalize(language)
  if (!wanted) return
  return (
    modelLanguages.find((code) => normalize(code) === wanted) ??
    modelLanguages.find((code) => baseOf(normalize(code)) === baseOf(wanted))
  )
}

/** The model that recognizes a language, the first one listed that has it. */
export function findModel(language: string): TinyAsrModelName | undefined {
  const names = Object.keys(TINYASR_MODELS) as TinyAsrModelName[]
  return names.find((name) => resolveLanguage(language, TINYASR_MODELS[name]))
}

/** Every language a model can be found for, as the models name them. */
export function listLanguages(): string[] {
  return [...new Set(Object.values(TINYASR_MODELS).flat())]
}
