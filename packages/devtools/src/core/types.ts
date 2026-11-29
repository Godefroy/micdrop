import type {
  MicdropClassification,
  MicdropConversationItem,
  MicdropToolCall,
  MicdropTurnMetrics,
  MicdropUsage,
} from '@micdrop/client'

/**
 * Something that happened during a call, as the client saw it. Every event
 * carries `at`, the time it was recorded in ms since the epoch, on the clock
 * of the client.
 */
export type TimelineEvent = TimelineEventInput & { at: number }

/** An event before it is stamped by {@link CallTimeline.record} */
export type TimelineEventInput =
  /** A call is starting: the microphone and the connection are opening */
  | { type: 'callStart' }
  /** The connection is open and the call runs */
  | { type: 'callConnected' }
  /** The connection dropped, the call waits for a new one */
  | { type: 'reconnecting' }
  /** The call is over */
  | { type: 'callStop' }
  /**
   * The user started speaking. `overAssistant` tells whether the voice of the
   * assistant was playing, which then gets cut short.
   */
  | { type: 'userStart'; overAssistant?: boolean }
  /** The user stopped speaking */
  | { type: 'userStop' }
  /** The client waits for the server to answer */
  | { type: 'processing' }
  /** The voice of the assistant started playing */
  | { type: 'assistantStart' }
  /** The voice of the assistant stopped playing */
  | { type: 'assistantStop' }
  | { type: 'mute' }
  | { type: 'unmute' }
  | { type: 'pause' }
  | { type: 'resume' }
  /** An item was added to the conversation */
  | { type: 'message'; message: MicdropConversationItem }
  /**
   * The answer being written. The partial messages of one answer collapse
   * into a single event: `at` is when the first one came, `content` the last.
   */
  | { type: 'partial'; content: string }
  /** The server dropped the last message of the user, heard by mistake */
  | { type: 'userMessageCancelled' }
  | { type: 'toolCall'; toolCall: MicdropToolCall }
  | { type: 'classification'; classification: MicdropClassification }
  /** Latency and usage of a turn, from a server calling `forwardMetrics()` */
  | { type: 'metrics'; metrics: MicdropTurnMetrics }
  | { type: 'error'; code: string; message: string }
  /** The server asked to end the call */
  | { type: 'endCall' }

export type TimelineEventType = TimelineEvent['type']

/** A stretch of time on the clock of the client, `end` missing while it lasts */
export interface TimelineSpan {
  start: number
  end?: number
}

/** A step of the wait for an answer, in the latency waterfall */
export type LatencyStep =
  /** From the end of the user speech to the transcript */
  | 'stt'
  /** From the transcript to the agent being asked, a classifier for instance */
  | 'wait'
  /** From asking the agent to its first piece of text */
  | 'llm'
  /** From that first piece of text to the first chunk of voice */
  | 'tts'
  /** A realtime model, which hears and speaks in one step */
  | 'model'
  /** Measured by the client, from the end of the user speech to the voice playing */
  | 'felt'

export interface LatencySegment {
  step: LatencyStep
  /** Offset from the start of the waterfall, in ms */
  offset: number
  duration: number
}

/** A tool the agent ran during a turn */
export interface TimelineToolCall {
  at: number
  name: string
  parameters: any
  output?: any
}

/**
 * A turn of the call: the user speaking and the assistant answering, or the
 * assistant speaking on its own, the first message for instance.
 */
export interface TimelineTurn {
  /** Rank of the turn in the timeline, from 1 */
  key: number
  /** Rank of the turn on the server, when its metrics came */
  index?: number
  trigger: 'user' | 'assistant'
  /**
   * `live` while the turn runs, `done` once over. A turn whose metrics are
   * awaited stays live until they come, or until the call stops.
   */
  status: 'live' | 'done'
  /** First event of the turn, on the clock of the client */
  start: number
  /** Last event of the turn, while it is done */
  end?: number
  /** When the user spoke, on the clock of the client */
  userSpeech: TimelineSpan[]
  /** When the voice of the assistant played, on the clock of the client */
  assistantVoice: TimelineSpan[]
  /** What the user said, from the conversation */
  transcript?: string
  /** The server dropped the user message of this turn */
  transcriptCancelled: boolean
  /** The answer, settled, or as it was being written when cut short */
  answer?: string
  /** The answer only got as far as a partial message */
  answerPartial: boolean
  toolCalls: TimelineToolCall[]
  classification?: MicdropClassification
  /** The user spoke over the answer, or muted */
  interrupted: boolean
  /** Latency and usage measured by the server, with `forwardMetrics()` */
  metrics?: MicdropTurnMetrics
  /**
   * The wait for the answer, step by step. From the metrics when they came,
   * else from what the client heard, in a single `felt` step.
   */
  waterfall: LatencySegment[]
  /**
   * From the end of the user speech to the voice playing, as the client
   * hears it: the network and the buffering of the speaker included
   */
  feltLatency?: number
  errors: { at: number; code: string; message: string }[]
  /** Events that make up the turn, in the order they came */
  events: TimelineEvent[]
}

/** How a latency spread over the turns of a call, in ms */
export interface TimelineLatencyStats {
  count: number
  median: number
  p95: number
  max: number
}

/** What the timeline holds, added up */
export interface TimelineSummary {
  turns: number
  interruptions: number
  /** Turns that came with metrics from the server */
  measuredTurns: number
  latency: {
    total?: TimelineLatencyStats
    stt?: TimelineLatencyStats
    llm?: TimelineLatencyStats
    tts?: TimelineLatencyStats
    felt?: TimelineLatencyStats
  }
  /** Usage added up over the turns measured by the server */
  usage: MicdropUsage
  toolCalls: number
  errors: number
}

/** A call written out for a bug report, read back by {@link CallTimeline.load} */
export interface CallExport {
  format: 'micdrop-call'
  version: 1
  exportedAt: string
  /** First event of the call, in ms since the epoch */
  startedAt?: number
  summary: TimelineSummary
  /** Turns without their events, which `events` already holds */
  turns: Omit<TimelineTurn, 'events'>[]
  events: TimelineEvent[]
  /** Free fields added by the exporter: the browser, the app version… */
  environment?: Record<string, unknown>
}
