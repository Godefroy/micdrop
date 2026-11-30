import { buildTurns } from './buildTurns'
import { summarize } from './summarize'
import type {
  CallExport,
  TimelineEvent,
  TimelineEventInput,
  TimelineSummary,
  TimelineTurn,
} from './types'

export interface CallTimelineOptions {
  /**
   * How many events are kept, the oldest dropped first. A call of an hour
   * stays far below the default.
   */
  maxEvents?: number
}

/**
 * The events of a call and the turns they make, for a developer tool.
 *
 * It holds plain data and touches neither the DOM nor the client, so it runs
 * in a browser, in React Native and in Node alike. {@link attachTimeline}
 * feeds it from a client, {@link CallTimeline.load} from an exported call.
 */
export class CallTimeline {
  private list: TimelineEvent[] = []
  private listeners = new Set<() => void>()
  private cache?: { turns: TimelineTurn[]; summary: TimelineSummary }
  // The partial message being written, which the next ones update
  private openPartial?: Extract<TimelineEvent, { type: 'partial' }>
  private maxEvents: number
  /** Increments on every change, for `useSyncExternalStore` and the like */
  version = 0
  /**
   * The events come from an exported call rather than from a client, so
   * nothing in them is live anymore
   */
  replay = false

  constructor(options: CallTimelineOptions = {}) {
    this.maxEvents = options.maxEvents ?? 10000
  }

  /** The events, oldest first */
  get events(): readonly TimelineEvent[] {
    return this.list
  }

  /** The turns the events make, oldest first */
  get turns(): TimelineTurn[] {
    return this.compute().turns
  }

  get summary(): TimelineSummary {
    return this.compute().summary
  }

  /**
   * Adds an event, stamped with the current time unless it has `at`
   * @param event - What happened
   */
  record(event: TimelineEventInput & { at?: number }) {
    const at = event.at ?? Date.now()

    // The partial messages of an answer make one event
    if (event.type === 'partial') {
      if (this.openPartial) {
        this.openPartial.content = event.content
        this.changed()
        return
      }
      if (!event.content) return
    }

    // A call that starts takes the place of the one loaded
    if (event.type === 'callStart' && this.replay) {
      this.replay = false
      this.list = []
    }

    const stamped = { ...event, at } as TimelineEvent
    if (stamped.type === 'partial') {
      this.openPartial = stamped
    } else if (
      stamped.type === 'userStart' ||
      stamped.type === 'metrics' ||
      stamped.type === 'userMessageCancelled' ||
      stamped.type === 'callStart' ||
      (stamped.type === 'message' && stamped.message.role === 'assistant')
    ) {
      this.openPartial = undefined
    }

    this.list.push(stamped)
    if (this.list.length > this.maxEvents) {
      this.list.splice(0, this.list.length - this.maxEvents)
    }
    this.changed()
  }

  /** Forgets every event */
  clear() {
    this.list = []
    this.openPartial = undefined
    this.replay = false
    this.changed()
  }

  /**
   * Replaces the events with those of an exported call, to look at it again
   * @param data - What {@link CallTimeline.toJSON} wrote, parsed or not
   */
  load(data: CallExport | string) {
    const parsed: CallExport =
      typeof data === 'string' ? JSON.parse(data) : data
    if (parsed?.format !== 'micdrop-call' || !Array.isArray(parsed.events)) {
      throw new Error('Not a call exported by @micdrop/devtools')
    }
    this.list = parsed.events.slice(-this.maxEvents)
    this.openPartial = undefined
    this.replay = true
    this.changed()
  }

  /**
   * Calls a function on every change
   * @returns A function that stops calling it
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Writes the call out, to attach to a bug report
   * @param environment - Free fields to add, the browser for instance
   */
  toJSON(environment?: Record<string, unknown>): CallExport {
    const { turns, summary } = this.compute()
    return {
      format: 'micdrop-call',
      version: 1,
      exportedAt: new Date().toISOString(),
      startedAt: this.list[0]?.at,
      summary,
      turns: turns.map(({ events, ...turn }) => turn),
      events: this.list,
      ...(environment ? { environment } : {}),
    }
  }

  private compute() {
    if (!this.cache) {
      const turns = buildTurns(this.list, { replay: this.replay })
      this.cache = { turns, summary: summarize(turns) }
    }
    return this.cache
  }

  private changed() {
    this.cache = undefined
    this.version++
    for (const listener of this.listeners) listener()
  }
}
