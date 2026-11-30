import type { MicdropConversationItem } from '@micdrop/client'
import {
  formatCount,
  formatDuration,
  LATENCY_STEP_LABELS,
  latencyGrade,
} from '../core/format'
import type {
  TimelineEvent,
  TimelineSummary,
  TimelineTurn,
} from '../core/types'

export type DevtoolsTab = 'timeline' | 'conversation' | 'events'

/** Who has the floor, read from the last events */
export type DevtoolsActivity =
  | 'idle'
  | 'listening'
  | 'userSpeaking'
  | 'processing'
  | 'assistantSpeaking'
  | 'reconnecting'
  | 'replay'

/** Waterfalls share one scale, at least this long, so turns compare at a glance */
const MIN_SCALE = 1500 // ms

/** Longest JSON shown in a detail, the export keeps the rest */
const MAX_JSON = 20000

export function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function json(value: unknown): string {
  let text: string
  try {
    text =
      typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '')
  } catch {
    text = String(value)
  }
  if (text.length > MAX_JSON) text = `${text.slice(0, MAX_JSON)}\n…`
  return `<pre>${escapeHtml(text)}</pre>`
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/** A count in bold, followed by its word */
const bold = (count: number, word: string) =>
  `<b class="num">${count}</b> ${word}${count === 1 ? '' : 's'}`

const percent = (value: number) => `${Math.max(0, Math.min(100, value))}%`

/** Where the call stands, from the state events it recorded */
export function activityOf(events: readonly TimelineEvent[]): DevtoolsActivity {
  let started = false
  let reconnecting = false
  let user = false
  let assistant = false
  let processing = false
  for (const event of events) {
    switch (event.type) {
      case 'callStart':
      case 'callConnected':
        started = true
        reconnecting = false
        break
      case 'reconnecting':
        reconnecting = true
        break
      case 'callStop':
        started = user = assistant = processing = reconnecting = false
        break
      case 'userStart':
        user = true
        processing = false
        break
      case 'userStop':
        user = false
        break
      case 'processing':
        processing = true
        break
      case 'assistantStart':
        assistant = true
        processing = false
        break
      case 'assistantStop':
        assistant = false
        break
      case 'message':
        if (event.message.role === 'assistant' && !assistant) processing = false
        break
    }
  }
  if (reconnecting) return 'reconnecting'
  if (user) return 'userSpeaking'
  if (assistant) return 'assistantSpeaking'
  if (processing) return 'processing'
  return started ? 'listening' : 'idle'
}

const ACTIVITY_LABELS: Record<DevtoolsActivity, string> = {
  idle: 'No call',
  listening: 'Listening',
  userSpeaking: 'User speaking',
  processing: 'Processing',
  assistantSpeaking: 'Assistant speaking',
  reconnecting: 'Reconnecting',
  replay: 'Exported call',
}

/** The collapsed button: activity and last latency */
export function renderLauncher(
  activity: DevtoolsActivity,
  turns: readonly TimelineTurn[]
): string {
  const last = [...turns]
    .reverse()
    .find((turn) => turnLatency(turn) !== undefined)
  const latency = last && turnLatency(last)
  return `<span class="dot ${activity}"></span><span>Micdrop</span>${
    latency !== undefined
      ? `<span class="num ${latencyGrade(latency) ?? ''}">${formatDuration(latency)}</span>`
      : ''
  }`
}

/** The latency of a turn: the total of the server, or what the client heard */
function turnLatency(turn: TimelineTurn): number | undefined {
  return turn.metrics?.latency.total ?? turn.feltLatency
}

/** Header of the open panel: status, figures of the call and tabs */
export function renderHeader(
  activity: DevtoolsActivity,
  summary: TimelineSummary,
  tab: DevtoolsTab,
  counts: { events: number; messages: number },
  expanded: boolean
): string {
  const total = summary.latency.total ?? summary.latency.felt
  const stats: string[] = [`<span>${bold(summary.turns, 'turn')}</span>`]
  if (total) {
    stats.push(
      `<span>median <b class="num ${latencyGrade(total.median)}">${formatDuration(total.median)}</b></span>`,
      `<span>p95 <b class="num">${formatDuration(total.p95)}</b></span>`
    )
  }
  if (summary.interruptions) {
    stats.push(
      `<span><b class="num">${summary.interruptions}</b> interrupted</span>`
    )
  }
  if (summary.toolCalls) {
    stats.push(`<span>${bold(summary.toolCalls, 'tool call')}</span>`)
  }
  const { inputTokens, outputTokens } = summary.usage
  if (inputTokens !== undefined || outputTokens !== undefined) {
    stats.push(
      `<span>tokens <b class="num">${formatCount(inputTokens ?? 0)}</b> in · <b class="num">${formatCount(outputTokens ?? 0)}</b> out</span>`
    )
  }
  if (summary.errors) {
    stats.push(`<span class="slow">${bold(summary.errors, 'error')}</span>`)
  }
  if (summary.turns > 0 && summary.measuredTurns === 0) {
    stats.push(
      `<span title="Call forwardMetrics(server) on the server for the latency of each step and the usage">client timing only</span>`
    )
  }

  const tabButton = (id: DevtoolsTab, label: string) =>
    `<button role="tab" data-action="tab" data-tab="${id}" aria-selected="${tab === id}">${label}</button>`

  return `
    <div class="bar">
      <span class="dot ${activity}"></span>
      <span class="title">Micdrop</span>
      <span class="status">${ACTIVITY_LABELS[activity]}</span>
      <span class="spacer"></span>
      <button data-action="copy" title="Copy the call as JSON, for a bug report">Copy</button>
      <button data-action="download" title="Download the call as JSON">Export</button>
      <button data-action="load" title="Open a call exported earlier">Open</button>
      <button data-action="clear" title="Forget the events recorded so far">Clear</button>
      <button data-action="expand" aria-label="${expanded ? 'Shrink' : 'Enlarge'} the panel">${expanded ? '▾' : '▴'}</button>
      <button data-action="toggle" aria-label="Close the devtools">✕</button>
    </div>
    <div class="stats">${stats.join('')}</div>
    <div class="tabs" role="tablist">
      ${tabButton('timeline', 'Timeline')}
      ${tabButton('conversation', `Conversation (${counts.messages})`)}
      ${tabButton('events', `Events (${counts.events})`)}
    </div>`
}

/** The turns, each with its waterfall, its exchange and its usage */
export function renderTimeline(
  turns: readonly TimelineTurn[],
  now: number
): string {
  if (turns.length === 0) {
    return `<div class="empty">Turns show up here once a call starts.<br>Call <code>forwardMetrics(server)</code> on the server for the latency of each step.</div>`
  }
  const scale = Math.max(
    MIN_SCALE,
    ...turns.map((turn) => {
      const last = turn.waterfall[turn.waterfall.length - 1]
      return Math.max(
        last ? last.offset + last.duration : 0,
        turn.feltLatency ?? 0
      )
    })
  )
  return turns.map((turn) => renderTurn(turn, scale, now)).join('')
}

function renderTurn(turn: TimelineTurn, scale: number, now: number): string {
  const { metrics } = turn
  const latency = turnLatency(turn)
  const tags = [
    `<span class="tag ${turn.trigger}">${turn.trigger === 'user' ? 'User' : 'Assistant'}</span>`,
  ]
  if (turn.interrupted)
    tags.push('<span class="tag interrupted">Interrupted</span>')
  if (turn.status === 'live') tags.push('<span class="tag live">Live</span>')
  if (turn.errors.length) tags.push('<span class="tag error">Error</span>')
  if (metrics?.model) {
    tags.push(`<span class="model">${escapeHtml(metrics.model)}</span>`)
  }

  const parts: string[] = [
    `<div class="head"><span class="idx num">#${turn.key}</span>${tags.join('')}${
      latency !== undefined
        ? `<span class="total num ${latencyGrade(latency)}" title="${metrics?.latency.total !== undefined ? 'Silence measured by the server' : 'Silence heard by the client'}">${formatDuration(latency)}</span>`
        : ''
    }</div>`,
  ]

  if (turn.waterfall.length) {
    parts.push(renderWaterfall(turn, scale))
  }
  parts.push(renderPhases(turn, now))

  if (turn.transcript !== undefined) {
    parts.push(
      `<p class="line user"><span class="who">User</span><span class="${turn.transcriptCancelled ? 'cancelled' : ''}">${escapeHtml(turn.transcript)}</span></p>`
    )
  }
  for (const [i, call] of turn.toolCalls.entries()) {
    parts.push(
      `<details data-key="tool-${turn.key}-${i}"><summary>Tool <b>${escapeHtml(call.name)}</b></summary>${json({ parameters: call.parameters, output: call.output })}</details>`
    )
  }
  if (turn.answer !== undefined) {
    parts.push(
      `<p class="line assistant"><span class="who">Assistant</span><span class="${turn.answerPartial ? 'partial' : ''}">${escapeHtml(turn.answer)}</span></p>`
    )
  }
  if (turn.classification) {
    parts.push(
      `<details data-key="class-${turn.key}"><summary>Classification · ${formatDuration(turn.classification.duration)}</summary>${json(turn.classification.result)}</details>`
    )
  }
  for (const error of turn.errors) {
    parts.push(
      `<p class="line slow">${escapeHtml(error.code)}: ${escapeHtml(error.message)}</p>`
    )
  }
  if (metrics) parts.push(renderUsage(turn))

  return `<article class="turn ${turn.status}">${parts.join('')}</article>`
}

function renderWaterfall(turn: TimelineTurn, scale: number): string {
  const segments = turn.waterfall
    .map(
      (segment) =>
        `<div class="seg ${segment.step}" style="left:${percent((segment.offset / scale) * 100)};width:${percent((segment.duration / scale) * 100)}" title="${LATENCY_STEP_LABELS[segment.step]}: ${formatDuration(segment.duration)}"></div>`
    )
    .join('')
  // What the client heard, against what the server measured
  const felt =
    turn.metrics && turn.feltLatency !== undefined
      ? `<div class="felt-mark" style="left:${percent((turn.feltLatency / scale) * 100)}" title="Heard by the client: ${formatDuration(turn.feltLatency)}"></div>`
      : ''
  const grid = `background-size:${(500 / scale) * 100}% 100%`
  const legend = turn.waterfall
    .map(
      (segment) =>
        `<span class="key ${segment.step}">${segment.step} <b class="num">${formatDuration(segment.duration)}</b></span>`
    )
    .join('')
  const feltKey =
    turn.metrics && turn.feltLatency !== undefined
      ? `<span title="From the end of the user speech to the voice playing, as the client heard it">felt <b class="num">${formatDuration(turn.feltLatency)}</b></span>`
      : ''
  return `<div class="waterfall" style="${grid}">${segments}${felt}</div><div class="legend">${legend}${feltKey}</div>`
}

/** The turn on the clock of the client: the user speaking, the voice playing, the tools */
function renderPhases(turn: TimelineTurn, now: number): string {
  const end = Math.max(turn.end ?? now, turn.start + 1)
  const length = end - turn.start
  const place = (start: number, stop?: number) =>
    `left:${percent(((start - turn.start) / length) * 100)};width:${percent((((stop ?? end) - start) / length) * 100)}`
  const spans = [
    ...turn.userSpeech.map(
      (span) =>
        `<div class="phase user" style="${place(span.start, span.end)}" title="User speaking"></div>`
    ),
    ...turn.assistantVoice.map(
      (span) =>
        `<div class="phase voice" style="${place(span.start, span.end)}" title="Assistant voice"></div>`
    ),
    ...turn.toolCalls.map(
      (call) =>
        `<div class="tick" style="left:${percent(((call.at - turn.start) / length) * 100)}" title="Tool ${escapeHtml(call.name)}"></div>`
    ),
  ]
  if (spans.length === 0) return ''
  return `<div class="phases" title="${formatDuration(length)} on the clock of the client">${spans.join('')}</div>`
}

function renderUsage(turn: TimelineTurn): string {
  const usage = turn.metrics!.usage
  const items: string[] = []
  if (usage.inputAudioSeconds) {
    items.push(`audio in ${usage.inputAudioSeconds.toFixed(1)} s`)
  }
  if (usage.outputAudioSeconds) {
    items.push(`audio out ${usage.outputAudioSeconds.toFixed(1)} s`)
  }
  if (usage.ttsCharacters)
    items.push(`${formatCount(usage.ttsCharacters)} chars`)
  if (usage.inputTokens !== undefined) {
    const cached = usage.cachedInputTokens
      ? ` (${formatCount(usage.cachedInputTokens)} cached)`
      : ''
    items.push(`${formatCount(usage.inputTokens)} tokens in${cached}`)
  }
  if (usage.outputTokens !== undefined) {
    items.push(`${formatCount(usage.outputTokens)} out`)
  }
  if (turn.metrics!.contextLength !== undefined) {
    items.push(`context ${plural(turn.metrics!.contextLength, 'item')}`)
  }
  if (items.length === 0) return ''
  return `<div class="usage num">${items.join(' · ')}</div>`
}

/** The conversation as the client holds it, cancelled messages struck out */
export function conversationOf(
  events: readonly TimelineEvent[]
): { item: MicdropConversationItem; cancelled: boolean }[] {
  const items: { item: MicdropConversationItem; cancelled: boolean }[] = []
  for (const event of events) {
    if (event.type === 'message') {
      items.push({ item: event.message, cancelled: false })
    } else if (event.type === 'userMessageCancelled') {
      const last = [...items]
        .reverse()
        .find((entry) => entry.item.role === 'user' && !entry.cancelled)
      if (last) last.cancelled = true
    } else if (event.type === 'callStart') {
      items.length = 0
    }
  }
  return items
}

export function renderConversation(events: readonly TimelineEvent[]): string {
  const items = conversationOf(events)
  if (items.length === 0) {
    return '<div class="empty">The messages of the call show up here.</div>'
  }
  return items
    .map(({ item, cancelled }, i) => {
      if (item.role === 'tool_call') {
        return `<details data-key="conv-${i}"><summary>Tool call <b>${escapeHtml(item.toolName)}</b></summary>${json(item.parameters)}</details>`
      }
      if (item.role === 'tool_result') {
        return `<details data-key="conv-${i}"><summary>Tool result <b>${escapeHtml(item.toolName)}</b></summary>${json(item.output)}</details>`
      }
      const who =
        item.role === 'user'
          ? 'User'
          : item.role === 'assistant'
            ? 'Assistant'
            : 'System'
      const metadata = item.metadata
        ? `<details data-key="meta-${i}"><summary>metadata</summary>${json(item.metadata)}</details>`
        : ''
      return `<div><p class="line ${item.role}"><span class="who">${who}</span><span class="${cancelled ? 'cancelled' : ''}">${escapeHtml(item.content)}</span></p>${metadata}</div>`
    })
    .join('')
}

/** A short line about an event, for the raw log */
function describe(event: TimelineEvent): string {
  switch (event.type) {
    case 'message':
      return 'content' in event.message
        ? `${event.message.role}: ${event.message.content}`
        : `${event.message.role}: ${event.message.toolName}`
    case 'partial':
      return event.content
    case 'toolCall':
      return event.toolCall.name
    case 'metrics':
      return `turn ${event.metrics.index}, total ${formatDuration(event.metrics.latency.total)}`
    case 'classification':
      return formatDuration(event.classification.duration)
    case 'error':
      return `${event.code}: ${event.message}`
    case 'userStart':
      return event.overAssistant ? 'over the assistant' : ''
    default:
      return ''
  }
}

const DETAILED = new Set<TimelineEvent['type']>([
  'message',
  'partial',
  'toolCall',
  'metrics',
  'classification',
  'error',
])

export function renderEvents(events: readonly TimelineEvent[]): string {
  if (events.length === 0) {
    return '<div class="empty">Every event of the call shows up here.</div>'
  }
  const origin = events[0].at
  return events
    .map((event, i) => {
      const line = `<span class="at num">+${((event.at - origin) / 1000).toFixed(3)}s</span><span class="type">${event.type}</span><span class="info">${escapeHtml(describe(event))}</span>`
      if (!DETAILED.has(event.type)) {
        return `<div class="event"><div class="row">${line}</div></div>`
      }
      const { at, type, ...data } = event
      return `<details class="event" data-key="event-${i}"><summary>${line}</summary>${json(data)}</details>`
    })
    .join('')
}
