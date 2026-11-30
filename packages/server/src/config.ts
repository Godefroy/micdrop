import type { AudioFilter, VADConfig } from '@micdrop/core'
import type { Agent } from './agent'
import type { Classifier } from './classifier'
import { deprecate, type MicdropLoggerInput } from './Logger'
import type { MicdropClassifierOptions } from './pipeline'
import type { Realtime } from './realtime'
import type { STT } from './stt'
import type { TTS } from './tts'
import type { TurnDetector } from './types'

/**
 * How long an answer waits once the detector asked for the rest of a sentence.
 *
 * The way out of a wrong verdict: a speaker who never comes back still gets an
 * answer instead of a call that goes quiet.
 */
const DEFAULT_TURN_MAX_WAIT = 4000 // ms

/** How the turns of the user are found and closed */
export interface MicdropTurnsConfig {
  /**
   * Detects the turns of the user on the server, from the audio it receives,
   * instead of leaving them to the client.
   *
   * A phone line needs it, since its audio comes in one continuous stream. A
   * client over a WebSocket or WebRTC follows on its own: told `ServerTurns`,
   * it streams its whole microphone and stops running its own VAD.
   * `'silero'` needs the model, which `import '@micdrop/silero/node'` loads.
   */
  vad?: VADConfig

  /**
   * Waits for the rest of the sentence when the speaker paused in the middle
   * of one, instead of answering an unfinished question.
   *
   * With `vad`, it decides when each turn the server detects is over. Without
   * it, the client detects the turns, and running the detector in the client
   * reaches the same decision without the round trip and can then close its
   * turns sooner. The server one is for the browsers where the model has
   * nowhere to run.
   */
  detector?: TurnDetector

  /** How long to wait for the rest of a sentence, 4000 ms by default */
  maxWait?: number
}

/** A classifier, and how the server uses it */
export interface MicdropClassificationConfig extends MicdropClassifierOptions {
  /**
   * Classifies each turn of the user when it ends, with a `MicdropTurnInput`:
   * the turn, and the turn before with its answer.
   *
   * It works next to the agent and leaves the answer to it. A classification
   * of the turn goes in the metadata of its last user message, under
   * `classification`, where `getTurnClassification()` reads it.
   */
  classifier: Classifier<any, any>
}

interface MicdropCommonConfig {
  /**
   * Opening line, spoken before the user has said anything, or
   * `{ generate: true }` to ask the agent for it, so the greeting can lean on
   * the system prompt and on whatever the call was given.
   *
   * It goes into the conversation like any other assistant message. Leaving it
   * out hands the first turn to the user.
   */
  firstMessage?: string | { generate: true }

  /**
   * Sends the answer to the client while it is still being written, on top of
   * the complete message that follows.
   *
   * Works with any agent, since the text is read from the stream it writes to.
   * Off by default, since a client that only displays finished messages has
   * nothing to do with it.
   */
  partialMessages?: boolean

  /**
   * How the turns of the user are found and closed. The client detects them
   * by default.
   */
  turns?: MicdropTurnsConfig

  /** Classifies each turn of the user, next to the answer */
  classification?: MicdropClassificationConfig

  /**
   * Filters the audio of the user as it arrives, one filter after the other,
   * before turn detection, transcription and the `UserAudio` event.
   *
   * Suits a phone line, whose audio reaches the server as it was captured:
   * `RnnoiseFilter` from `@micdrop/rnnoise` removes the background noise.
   * Give each call its own filters, since they hold the state of its stream.
   */
  audioFilters?: AudioFilter[]

  /**
   * Where the logs of the call go, each line carrying the call id and the
   * component that logged it: `true` or a level such as `'debug'` for the
   * console, a logger of the application (pino, winston, `console`, the
   * logger of a Fastify request...), or a function receiving each entry.
   *
   * Left out, the call logs through the default logger, which writes the
   * warnings and errors to the console, or the level `MICDROP_LOG` gives.
   */
  logger?: MicdropLoggerInput

  /** Id of the call in its log lines, a random one by default */
  callId?: string

  /** @deprecated Use `firstMessage: { generate: true }` */
  generateFirstMessage?: boolean
  /** @deprecated Use `turns.vad` */
  vad?: VADConfig
  /** @deprecated Use `turns.detector` */
  turnDetector?: TurnDetector
  /** @deprecated Use `turns.maxWait` */
  turnMaxWait?: number
  /** @deprecated Use `classification.classifier` */
  classifier?: Classifier<any, any>
  /** @deprecated Use the options of `classification` */
  classifierOptions?: MicdropClassifierOptions
}

/** A call that transcribes the user, answers with an agent and speaks */
export interface MicdropPipelineConfig extends MicdropCommonConfig {
  /**
   * Turns what the user says into text, the one component a call cannot do
   * without. The server throws without it.
   *
   * It is fed the audio of each turn as it arrives, and the transcripts it
   * returns drive everything that follows.
   */
  stt?: STT

  /**
   * Generates the answers.
   *
   * Leaving it out turns the call into a one-way one: what the user says is
   * transcribed and sent to the client, and the assistant stays quiet unless
   * the application calls `speak()` itself.
   */
  agent?: Agent

  /**
   * Gives the answers a voice.
   *
   * Leaving it out keeps the call textual: the answer reaches the client as a
   * message and nothing is synthesized.
   */
  tts?: TTS

  realtime?: never
}

/** A call that a speech to speech model hears and answers */
export interface MicdropRealtimeConfig extends MicdropCommonConfig {
  /**
   * Hears the user and answers with its own voice, in place of `stt`, `agent`
   * and `tts`.
   *
   * The client does not change: it still detects when the user speaks, and the
   * turn it sends goes to the model as audio.
   */
  realtime: Realtime

  stt?: never
  agent?: never
  tts?: never
}

export type MicdropConfig = MicdropPipelineConfig | MicdropRealtimeConfig

/** The config with its deprecated forms read, and its defaults filled */
export interface ResolvedMicdropConfig {
  firstMessage?: string
  generateFirstMessage: boolean
  partialMessages: boolean
  vad?: VADConfig
  turnDetector?: TurnDetector
  turnMaxWait: number
  classifier?: Classifier<any, any>
  classifierOptions: MicdropClassifierOptions
  audioFilters: AudioFilter[]
}

export function resolveConfig(config: MicdropConfig): ResolvedMicdropConfig {
  warnDeprecatedConfig(config)
  const { firstMessage, turns, classification } = config
  const { classifier, ...classifierOptions } = classification ?? {
    classifier: config.classifier,
    ...config.classifierOptions,
  }
  return {
    firstMessage: typeof firstMessage === 'string' ? firstMessage : undefined,
    generateFirstMessage:
      typeof firstMessage === 'object'
        ? firstMessage.generate
        : !!config.generateFirstMessage,
    partialMessages: !!config.partialMessages,
    vad: turns?.vad ?? config.vad,
    turnDetector: turns?.detector ?? config.turnDetector,
    turnMaxWait: turns?.maxWait ?? config.turnMaxWait ?? DEFAULT_TURN_MAX_WAIT,
    classifier,
    classifierOptions,
    audioFilters: config.audioFilters ?? [],
  }
}

/** The deprecated forms of the config, and what replaces each */
const DEPRECATED_CONFIG: Array<[keyof MicdropConfig, string]> = [
  ['generateFirstMessage', 'use `firstMessage: { generate: true }`'],
  ['vad', 'use `turns.vad`'],
  ['turnDetector', 'use `turns.detector`'],
  ['turnMaxWait', 'use `turns.maxWait`'],
  ['classifier', 'use `classification.classifier`'],
  ['classifierOptions', 'use the options of `classification`'],
]

function warnDeprecatedConfig(config: MicdropConfig) {
  for (const [key, replacement] of DEPRECATED_CONFIG) {
    if (config[key] !== undefined) deprecate(`config.${key}`, replacement)
  }
}
