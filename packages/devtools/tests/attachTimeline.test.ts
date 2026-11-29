import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'
import type { MicdropState } from '@micdrop/client'
import { attachTimeline, CallTimeline, TimelineClient } from '../src/core'

const idle: MicdropState = {
  status: 'stopped',
  activity: 'idle',
  isStarting: false,
  isStarted: false,
  isMuted: false,
  isPaused: false,
  isReconnecting: false,
  isListening: false,
  isProcessing: false,
  isUserSpeaking: false,
  isAssistantSpeaking: false,
  isMicStarted: false,
  isMicMuted: false,
  micDeviceId: undefined,
  speakerDeviceId: undefined,
  micDevices: [],
  speakerDevices: [],
  conversation: [],
  partialAssistantMessage: '',
  error: undefined,
}

/** A client that only emits, driven by the test */
class FakeClient extends EventEmitter {
  state = idle

  set(changes: Partial<MicdropState>) {
    const previous = this.state
    this.state = { ...previous, ...changes }
    this.emit('StateChange', this.state, previous)
  }
}

const asClient = (client: FakeClient) => client as unknown as TimelineClient

describe('attachTimeline', () => {
  it('turns the state changes and events of a client into a timeline', () => {
    const client = new FakeClient()
    const { timeline, detach } = attachTimeline(asClient(client))

    client.set({ status: 'starting', isStarting: true })
    client.set({ status: 'started', isStarted: true, isStarting: false })
    client.set({ isUserSpeaking: true })
    client.set({ isUserSpeaking: false, isProcessing: true })
    client.emit('Message', { role: 'user', content: 'Hi' })
    client.emit('PartialAssistantMessage', 'Hel')
    client.emit('PartialAssistantMessage', 'Hello')
    client.emit('ToolCall', { name: 'clock', parameters: {}, output: 'noon' })
    client.set({ isProcessing: false, isAssistantSpeaking: true })
    client.set({ isAssistantSpeaking: false })
    client.emit('Error', { code: 'Connection', message: 'Lost' })
    client.emit('EndCall')
    client.set({ status: 'stopped', isStarted: false })

    assert.deepEqual(
      timeline.events.map((event) => event.type),
      [
        'callStart',
        'callConnected',
        'userStart',
        'userStop',
        'processing',
        'message',
        'partial',
        'toolCall',
        'assistantStart',
        'assistantStop',
        'error',
        'endCall',
        'callStop',
      ]
    )
    const [turn] = timeline.turns
    assert.equal(turn.transcript, 'Hi')
    assert.equal(turn.answer, 'Hello')
    assert.equal(turn.toolCalls[0].name, 'clock')
    assert.equal(turn.errors[0].message, 'Lost')

    detach()
    client.set({ status: 'starting' })
    assert.equal(timeline.events.length, 13)
  })

  it('tells when the user speaks over the assistant', () => {
    const client = new FakeClient()
    const { timeline } = attachTimeline(asClient(client))
    client.set({ isAssistantSpeaking: true })
    client.set({ isAssistantSpeaking: false, isUserSpeaking: true })
    const start = timeline.events.find((event) => event.type === 'userStart')
    assert.deepEqual(
      start && {
        type: start.type,
        overAssistant: (start as any).overAssistant,
      },
      { type: 'userStart', overAssistant: true }
    )
  })

  it('records a cancelled user message and the muting', () => {
    const client = new FakeClient()
    const { timeline } = attachTimeline(asClient(client))
    client.set({
      status: 'started',
      isStarted: true,
      conversation: [{ role: 'user', content: 'Hmm' }],
    })
    client.set({ conversation: [], isMuted: true })
    assert.deepEqual(
      timeline.events.map((event) => event.type),
      ['callConnected', 'mute', 'userMessageCancelled']
    )
  })

  it('forgets the previous call when a new one starts, unless asked to keep it', () => {
    const client = new FakeClient()
    const timeline = new CallTimeline()
    attachTimeline(asClient(client), { timeline })
    client.set({ status: 'starting' })
    client.set({ isUserSpeaking: true })
    client.set({ status: 'stopped', isUserSpeaking: false })
    client.set({ status: 'starting' })
    assert.deepEqual(
      timeline.events.map((event) => event.type),
      ['callStart']
    )

    const kept = new FakeClient()
    const { timeline: all } = attachTimeline(asClient(kept), {
      clearOnStart: false,
    })
    kept.set({ status: 'starting' })
    kept.set({ status: 'stopped' })
    kept.set({ status: 'starting' })
    assert.equal(
      all.events.filter((event) => event.type === 'callStart').length,
      2
    )
  })
})
