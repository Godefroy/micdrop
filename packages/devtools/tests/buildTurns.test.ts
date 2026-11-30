import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { MicdropTurnMetrics } from '@micdrop/client'
import {
  buildTurns,
  CallTimeline,
  metricsWaterfall,
  summarize,
  TimelineEvent,
  TimelineEventInput,
} from '../src/core'

/** Events stamped one after the other, `at` given or 10 ms apart */
function events(...list: (TimelineEventInput & { at?: number })[]) {
  let at = 1000
  return list.map((event) => {
    at = event.at ?? at + 10
    return { ...event, at } as TimelineEvent
  })
}

function metrics(
  index: number,
  overrides: Partial<MicdropTurnMetrics> = {}
): MicdropTurnMetrics {
  return {
    index,
    trigger: 'user',
    interrupted: false,
    timestamps: {
      start: 0,
      userStart: 0,
      userStop: 1000,
      transcript: 1100,
      answerStart: 1150,
      firstToken: 1500,
      firstAudio: 1700,
      lastAudio: 3000,
      end: 3500,
    },
    latency: { stt: 100, llm: 350, tts: 200, total: 700 },
    usage: {
      inputAudioSeconds: 1,
      outputAudioSeconds: 1.3,
      ttsCharacters: 40,
      inputTokens: 500,
      outputTokens: 20,
    },
    ...overrides,
  }
}

const user = (content: string) =>
  ({ type: 'message', message: { role: 'user', content } }) as const
const assistant = (content: string) =>
  ({ type: 'message', message: { role: 'assistant', content } }) as const

describe('buildTurns', () => {
  it('returns no turn for an empty call', () => {
    assert.deepEqual(buildTurns([]), [])
    assert.deepEqual(buildTurns(events({ type: 'callStart' })), [])
  })

  it('cuts a turn each time the user speaks, without metrics', () => {
    const turns = buildTurns(
      events(
        { type: 'callStart' },
        { type: 'callConnected' },
        assistant('Hello!'),
        { type: 'assistantStart' },
        { type: 'assistantStop' },
        { type: 'userStart', at: 2000 },
        { type: 'userStop', at: 3000 },
        { type: 'processing' },
        user('What time is it?'),
        assistant('Noon.'),
        { type: 'assistantStart', at: 3800 },
        { type: 'assistantStop', at: 4500 }
      )
    )
    assert.equal(turns.length, 2)

    assert.equal(turns[0].trigger, 'assistant')
    assert.equal(turns[0].answer, 'Hello!')
    assert.equal(turns[0].status, 'done')

    const [, second] = turns
    assert.equal(second.trigger, 'user')
    assert.equal(second.transcript, 'What time is it?')
    assert.equal(second.answer, 'Noon.')
    assert.equal(second.feltLatency, 800)
    assert.deepEqual(second.waterfall, [
      { step: 'felt', offset: 0, duration: 800 },
    ])
    assert.deepEqual(second.userSpeech, [{ start: 2000, end: 3000 }])
    assert.deepEqual(second.assistantVoice, [{ start: 3800, end: 4500 }])
    // The last turn runs until another one starts or the call stops
    assert.equal(second.status, 'live')
  })

  it('makes no turn of the wait that opens a call', () => {
    const turns = buildTurns(
      events(
        { type: 'callStart' },
        { type: 'processing' },
        { type: 'callConnected' },
        { type: 'userStart' },
        { type: 'userStop' },
        { type: 'metrics', metrics: metrics(1) }
      )
    )
    assert.equal(turns.length, 1)
    assert.equal(turns[0].index, 1)
    assert.equal(turns[0].trigger, 'user')
  })

  it('marks every turn done once the call stops', () => {
    const turns = buildTurns(
      events(
        { type: 'userStart' },
        { type: 'userStop' },
        user('Bye'),
        { type: 'assistantStart' },
        { type: 'callStop' }
      )
    )
    assert.equal(turns[0].status, 'done')
    // The voice cut by the end of the call ends with it
    assert.equal(turns[0].assistantVoice[0].end, turns[0].end)
  })

  it('pairs the metrics with their turn and the server messages with it', () => {
    const turns = buildTurns(
      events(
        { type: 'callStart' },
        assistant('Hello!'),
        { type: 'assistantStart' },
        { type: 'assistantStop' },
        {
          type: 'metrics',
          metrics: metrics(1, {
            trigger: 'assistant',
            latency: {},
            timestamps: { start: 0, answerStart: 0, firstAudio: 300, end: 900 },
          }),
        },
        { type: 'userStart' },
        { type: 'userStop' },
        user('Weather?'),
        {
          type: 'toolCall',
          toolCall: {
            name: 'weather',
            parameters: { city: 'Paris' },
            output: 'Sunny',
          },
        },
        assistant('Sunny.'),
        { type: 'assistantStart' },
        { type: 'assistantStop' },
        { type: 'metrics', metrics: metrics(2) }
      )
    )
    assert.equal(turns.length, 2)
    assert.equal(turns[0].index, 1)
    assert.equal(turns[0].trigger, 'assistant')
    assert.deepEqual(turns[0].waterfall, [
      { step: 'model', offset: 0, duration: 300 },
    ])

    const second = turns[1]
    assert.equal(second.index, 2)
    assert.equal(second.status, 'done')
    assert.equal(second.transcript, 'Weather?')
    assert.deepEqual(
      second.toolCalls.map((call) => call.output),
      ['Sunny']
    )
    assert.deepEqual(second.waterfall, [
      { step: 'stt', offset: 0, duration: 100 },
      { step: 'wait', offset: 100, duration: 50 },
      { step: 'llm', offset: 150, duration: 350 },
      { step: 'tts', offset: 500, duration: 200 },
    ])
  })

  it('keeps the next turn apart when the user speaks before the metrics come', () => {
    const turns = buildTurns(
      events(
        { type: 'userStart' },
        { type: 'userStop' },
        user('Tell me a story'),
        { type: 'partial', content: 'Once upon' },
        { type: 'assistantStart' },
        // The user cuts in: the client hears it before the server reports
        { type: 'userStart', overAssistant: true },
        { type: 'assistantStop' },
        { type: 'metrics', metrics: metrics(1, { interrupted: true }) },
        { type: 'userStop' },
        user('Stop'),
        assistant('OK.')
      )
    )
    assert.equal(turns.length, 2)
    const [first, second] = turns
    assert.equal(first.index, 1)
    assert.equal(first.interrupted, true)
    assert.equal(first.answer, 'Once upon')
    assert.equal(first.answerPartial, true)
    assert.equal(first.status, 'done')

    assert.equal(second.index, undefined)
    assert.equal(second.transcript, 'Stop')
    assert.equal(second.answer, 'OK.')
    assert.equal(second.status, 'live')
    assert.equal(second.userSpeech.length, 1)
  })

  it('sends a late server message to the turn still awaiting its metrics', () => {
    const turns = buildTurns(
      events(
        { type: 'metrics', metrics: metrics(1, { trigger: 'assistant' }) },
        { type: 'userStart' },
        { type: 'userStop' },
        { type: 'userStart' },
        // Transcript of the first speech, after the user spoke again
        user('First'),
        { type: 'metrics', metrics: metrics(2) },
        { type: 'userStop' },
        user('Second')
      )
    )
    assert.deepEqual(
      turns.map((turn) => turn.transcript),
      [undefined, 'First', 'Second']
    )
  })

  it('flags an interruption heard by the client alone', () => {
    const turns = buildTurns(
      events(
        { type: 'userStart' },
        { type: 'userStop' },
        { type: 'assistantStart' },
        { type: 'userStart' }
      )
    )
    assert.equal(turns[0].interrupted, true)
    assert.equal(turns[1].interrupted, false)
  })

  it('marks a transcript the server cancelled', () => {
    const [turn] = buildTurns(
      events({ type: 'userStart' }, { type: 'userStop' }, user('Hmm'), {
        type: 'userMessageCancelled',
      })
    )
    assert.equal(turn.transcriptCancelled, true)
  })

  it('reads tool calls from the conversation when no ToolCall event came', () => {
    const [turn] = buildTurns(
      events(
        { type: 'userStart' },
        {
          type: 'message',
          message: {
            role: 'tool_call',
            toolCallId: '1',
            toolName: 'search',
            parameters: '{"q":"micdrop"}',
          },
        },
        {
          type: 'message',
          message: {
            role: 'tool_result',
            toolCallId: '1',
            toolName: 'search',
            output: '"found"',
          },
        }
      )
    )
    assert.deepEqual(
      turn.toolCalls.map(({ name, parameters, output }) => ({
        name,
        parameters,
        output,
      })),
      [{ name: 'search', parameters: { q: 'micdrop' }, output: 'found' }]
    )
  })

  it('starts a new turn on a new call kept in the same timeline', () => {
    const turns = buildTurns(
      events(
        { type: 'callStart' },
        { type: 'userStart' },
        { type: 'callStop' },
        { type: 'callStart' },
        { type: 'userStart' }
      )
    )
    assert.equal(turns.length, 2)
    assert.equal(turns[1].status, 'live')
  })
})

describe('metricsWaterfall', () => {
  it('shows a realtime model as a single step', () => {
    const segments = metricsWaterfall(
      metrics(1, {
        timestamps: {
          start: 0,
          userStart: 0,
          userStop: 1000,
          firstAudio: 1600,
          end: 3000,
        },
      })
    )
    assert.deepEqual(segments, [{ step: 'model', offset: 0, duration: 600 }])
  })

  it('keeps a streaming transcript ready at once', () => {
    const segments = metricsWaterfall(
      metrics(1, {
        timestamps: {
          start: 0,
          userStop: 1000,
          transcript: 1000,
          answerStart: 1000,
          firstToken: 1300,
          firstAudio: 1500,
          end: 2000,
        },
      })
    )
    assert.deepEqual(
      segments.map((segment) => [segment.step, segment.duration]),
      [
        ['stt', 0],
        ['llm', 300],
        ['tts', 200],
      ]
    )
  })
})

describe('summarize', () => {
  it('adds up latencies and usage over the measured turns', () => {
    const turns = buildTurns(
      events(
        { type: 'userStart' },
        { type: 'metrics', metrics: metrics(1) },
        { type: 'userStart' },
        {
          type: 'metrics',
          metrics: metrics(2, { latency: { total: 1300 }, interrupted: true }),
        }
      )
    )
    const summary = summarize(turns)
    assert.equal(summary.turns, 2)
    assert.equal(summary.measuredTurns, 2)
    assert.equal(summary.interruptions, 1)
    assert.equal(summary.latency.total?.median, 700)
    assert.equal(summary.latency.total?.max, 1300)
    assert.equal(summary.usage.inputTokens, 1000)
    assert.equal(summary.usage.ttsCharacters, 80)
  })
})

describe('CallTimeline', () => {
  it('collapses the partial messages of an answer into one event', () => {
    const timeline = new CallTimeline()
    timeline.record({ type: 'userStart', at: 1 })
    timeline.record({ type: 'partial', content: 'Hel', at: 2 })
    timeline.record({ type: 'partial', content: 'Hello', at: 3 })
    timeline.record({ type: 'partial', content: 'Hello there', at: 4 })
    assert.equal(timeline.events.length, 2)
    assert.deepEqual(timeline.events[1], {
      type: 'partial',
      content: 'Hello there',
      at: 2,
    })
    timeline.record({ ...assistant('Hello there!'), at: 5 })
    timeline.record({ type: 'partial', content: 'Next', at: 6 })
    assert.equal(timeline.events.length, 4)
  })

  it('notifies its listeners and caches the turns between changes', () => {
    const timeline = new CallTimeline()
    let calls = 0
    const unsubscribe = timeline.subscribe(() => calls++)
    timeline.record({ type: 'userStart' })
    const turns = timeline.turns
    assert.equal(timeline.turns, turns)
    timeline.record({ type: 'userStop' })
    assert.notEqual(timeline.turns, turns)
    unsubscribe()
    timeline.record({ type: 'userStart' })
    assert.equal(calls, 2)
    assert.equal(timeline.version, 3)
  })

  it('drops the oldest events past its limit', () => {
    const timeline = new CallTimeline({ maxEvents: 3 })
    for (let i = 0; i < 5; i++) timeline.record({ type: 'userStart', at: i })
    assert.deepEqual(
      timeline.events.map((event) => event.at),
      [2, 3, 4]
    )
  })

  it('shows a loaded call as over, until a new call starts', () => {
    const timeline = new CallTimeline()
    timeline.load({
      format: 'micdrop-call',
      version: 1,
      exportedAt: '',
      summary: summarize([]),
      turns: [],
      events: events({ type: 'callStart' }, { type: 'userStart' }),
    })
    assert.equal(timeline.replay, true)
    assert.equal(timeline.turns[0].status, 'done')
    timeline.record({ type: 'callStart' })
    assert.equal(timeline.replay, false)
    assert.equal(timeline.events.length, 1)
  })

  it('exports a call and loads it back', () => {
    const timeline = new CallTimeline()
    timeline.record({ type: 'userStart', at: 10 })
    timeline.record({ ...user('Hi'), at: 20 })
    timeline.record({ type: 'metrics', metrics: metrics(1), at: 30 })
    const exported = JSON.parse(
      JSON.stringify(timeline.toJSON({ app: 'test' }))
    )
    assert.equal(exported.format, 'micdrop-call')
    assert.equal(exported.startedAt, 10)
    assert.equal(exported.turns[0].transcript, 'Hi')
    assert.equal(exported.turns[0].events, undefined)
    assert.deepEqual(exported.environment, { app: 'test' })

    const copy = new CallTimeline()
    copy.load(JSON.stringify(exported))
    assert.deepEqual(copy.turns, timeline.turns)
    assert.throws(() => copy.load('{"format":"other"}'))
  })
})
