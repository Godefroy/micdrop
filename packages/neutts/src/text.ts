import { NEUTTS_LANGUAGES, NeuTTSLanguage, NeuTTSLocale } from './protocol'

// The model speaks 30 seconds at most in one go. These stay well under it at
// a slow pace, counting that a number takes longer to say than to write.
const MAX_LENGTH = 250
const MAX_LENGTH_CJK = 80

/** Reads "fr", "fr-FR" or "fr_FR" as "fr", and keeps "en-GB". */
export function parseLanguage(language: string): NeuTTSLocale {
  const [code, region] = language.toLowerCase().split(/[-_]/)
  if (!NEUTTS_LANGUAGES.includes(code as NeuTTSLanguage)) {
    throw new Error(
      `NeuTTS does not speak "${language}", ` +
        `use one of ${NEUTTS_LANGUAGES.join(', ')}`
    )
  }
  return code === 'en' && region === 'gb' ? 'en-GB' : (code as NeuTTSLanguage)
}

/** The language itself, without the region. */
export function baseLanguage(locale: NeuTTSLocale): NeuTTSLanguage {
  return locale === 'en-GB' ? 'en' : locale
}

/**
 * Cuts a sentence too long for the model, after a punctuation mark if there
 * is one in the second half, else at a space.
 */
export function splitText(text: string, language: NeuTTSLocale): string[] {
  const max = ['zh', 'ja', 'ko'].includes(language)
    ? MAX_LENGTH_CJK
    : MAX_LENGTH
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const head = rest.slice(0, max)
    const cut =
      [/[\s\S]*(?:[.!?;:,…](?=\s)|[。！？；：，、])/, /[\s\S]*\s/]
        .map((pattern) => pattern.exec(head)?.[0].length ?? 0)
        .find((length) => length > max / 2) ?? max
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts
}
