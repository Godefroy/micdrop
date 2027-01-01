import type { NeuTTSLanguage } from './protocol'

/**
 * The stock voices of NeuTTS Mini 1, which ship with its runtime.
 *
 * Each one is the encoding of a few seconds of a recording, and the model
 * needs the words of that recording to speak with it. The first voice of a
 * language is its default.
 */
export interface NeuTTSVoice {
  name: string
  /** Language of the recording, the one the voice speaks best. */
  language: NeuTTSLanguage
  gender: 'female' | 'male'
  /** What the recording says. */
  transcript: string
}

export const NEUTTS_VOICES = [
  {
    name: 'arthur',
    language: 'en',
    gender: 'male',
    transcript: 'People look, but no one ever finds it.',
  },
  {
    name: 'nora',
    language: 'en',
    gender: 'female',
    transcript:
      'The cell is the basic unit of all living things, and all organisms are',
  },
  {
    name: 'jonas',
    language: 'de',
    gender: 'male',
    transcript: 'jeden, vom König bis zum einfachen Bürger.',
  },
  {
    name: 'lena',
    language: 'de',
    gender: 'female',
    transcript: 'Partikeln – Neutronen und Protonen.',
  },
  {
    name: 'javier',
    language: 'es',
    gender: 'male',
    transcript: 'Calificó de «habladuría política y boberías»',
  },
  {
    name: 'valeria',
    language: 'es',
    gender: 'female',
    transcript: 'cella, que quiere decir cuarto pequeño.',
  },
  {
    name: 'camille',
    language: 'fr',
    gender: 'female',
    transcript: 'Il peut être tiré en fil fin, qui peut être tordu',
  },
  {
    name: 'louis',
    language: 'fr',
    gender: 'male',
    transcript: 'très vivante des penchants spirituels de Muhammad.',
  },
  {
    name: 'elise',
    language: 'fr',
    gender: 'female',
    transcript: "permet également de mieux comprendre l'évolution des plumes",
  },
  {
    name: 'giulia',
    language: 'it',
    gender: 'female',
    transcript: 'Il termine acaro è usato formalmente dagli entomologi',
  },
  {
    name: 'luca',
    language: 'it',
    gender: 'male',
    transcript:
      'Non appena usciti dalla corrente, tornare a nuoto non risulterà',
  },
  {
    name: 'haruka',
    language: 'ja',
    gender: 'female',
    transcript: 'この共鳴では、磁場と電波の作用で',
  },
  {
    name: 'ren',
    language: 'ja',
    gender: 'male',
    transcript: 'そのため、単にラベルとして表記が追加されがちです',
  },
  {
    name: 'minji',
    language: 'ko',
    gender: 'female',
    transcript: '잠수함은 물밑에서 움직이도록 설계된 배이며,',
  },
  {
    name: 'junho',
    language: 'ko',
    gender: 'male',
    transcript: '이십 세기의 연구에 따르면 숨겨지거나 나타나는 두 가지 유전적',
  },
  {
    name: 'rafael',
    language: 'pt',
    gender: 'male',
    transcript: 'quilômetros de espessura no lado visível',
  },
  {
    name: 'sofia',
    language: 'pt',
    gender: 'female',
    transcript: 'Os fótons são ainda menores do que as partículas',
  },
  {
    name: 'wei',
    language: 'zh',
    gender: 'male',
    transcript: '原子如此微小,以至于这句话末尾的句号处可以',
  },
  {
    name: 'lin',
    language: 'zh',
    gender: 'female',
    transcript: '征服菲律宾时的战争开支是由菲律宾人民自己',
  },
  {
    name: 'jun',
    language: 'zh',
    gender: 'male',
    transcript: '这些夫妇可能会为他们的孩子制定收养计划。',
  },
] as const satisfies readonly NeuTTSVoice[]

export type NeuTTSVoiceName = (typeof NEUTTS_VOICES)[number]['name']
