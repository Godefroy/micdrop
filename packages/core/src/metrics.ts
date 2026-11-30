/**
 * What a language model consumed for one request, as its agent reports it.
 * Every field is optional: an agent fills what its provider returns.
 */
export interface MicdropLlmUsage {
  /** Model that answered, as the provider names it */
  model?: string
  /** Tokens the model read, cached ones included */
  inputTokens?: number
  /** Tokens the model wrote, reasoning included */
  outputTokens?: number
  /** Part of `inputTokens` served from the cache of the provider */
  cachedInputTokens?: number
}

/** What a turn, or a whole call, consumed */
export interface MicdropUsage {
  /** Seconds of user audio sent to the speech to text, or to the realtime model */
  inputAudioSeconds: number
  /** Seconds of assistant voice sent to the far end */
  outputAudioSeconds: number
  /** Characters of text sent to the text to speech */
  ttsCharacters: number
  /** Tokens the model read, when the agent reports them */
  inputTokens?: number
  /** Tokens the model wrote, when the agent reports them */
  outputTokens?: number
  /** Part of `inputTokens` served from the cache, when the agent reports it */
  cachedInputTokens?: number
}

/**
 * When each step of a turn happened, in ms since the epoch (`Date.now()`).
 * A step that did not happen is left out.
 */
export interface MicdropTurnTimestamps {
  /** The turn opened */
  start: number
  /** The user started speaking */
  userStart?: number
  /** The user stopped speaking, and the turn closed */
  userStop?: number
  /** The last transcript of the turn landed */
  transcript?: number
  /** The agent was asked for an answer, or the text to speak was handed over */
  answerStart?: number
  /** The first piece of text of the answer came out of the agent */
  firstToken?: number
  /** The text of the answer was fully written */
  answerEnd?: number
  /** The first chunk of the assistant voice went out */
  firstAudio?: number
  /** The last chunk of the assistant voice went out */
  lastAudio?: number
  /** The turn was over: the answer was played, skipped or interrupted */
  end: number
}

/**
 * Where the time of a turn went, in ms. A step that did not happen, or that
 * the pipeline cannot tell apart, is left out.
 */
export interface MicdropTurnLatency {
  /**
   * From the end of the user speech to the final transcript. 0 when a
   * streaming speech to text had it ready before the turn closed.
   */
  stt?: number
  /** From asking the agent for an answer to its first piece of text */
  llm?: number
  /** From the first piece of text to the first chunk of voice */
  tts?: number
  /**
   * From the end of the user speech to the first chunk of the assistant
   * voice: the silence the user hears
   */
  total?: number
}

/** Metrics of one turn: a user speaking and the assistant answering */
export interface MicdropTurnMetrics {
  /** Rank of the turn in the call, from 1 */
  index: number
  /**
   * Who opened it: the user by speaking, or the assistant, with the first
   * message or an answer or speech the application asked for
   */
  trigger: 'user' | 'assistant'
  /** The user spoke again, or muted, before the answer was over */
  interrupted: boolean
  /** Model that answered, when the agent reports it */
  model?: string
  timestamps: MicdropTurnTimestamps
  latency: MicdropTurnLatency
  usage: MicdropUsage
  /**
   * How many items of the conversation the agent was given for the answer,
   * the system prompt included. On the server, the `Metrics` event gives
   * these items themselves, which stay right after a handoff.
   */
  contextLength?: number
}

/** How a latency spread over the turns of a call, in ms */
export interface MicdropLatencyStats {
  /** Turns that measured it */
  count: number
  average: number
  median: number
  p95: number
  max: number
}

/** Metrics of a whole call, given with `End` */
export interface MicdropCallMetrics {
  /** When the call started, in ms since the epoch */
  startedAt: number
  /** How long the call lasted, in ms */
  duration: number
  /** Turns reported with `Metrics` */
  turns: number
  /** Turns the user cut short */
  interruptions: number
  /** Everything the call consumed, outside the turns included */
  usage: MicdropUsage
  latency: {
    stt?: MicdropLatencyStats
    llm?: MicdropLatencyStats
    tts?: MicdropLatencyStats
    total?: MicdropLatencyStats
  }
}
