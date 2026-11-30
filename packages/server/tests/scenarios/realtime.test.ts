import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { MicdropServer, Realtime, RealtimeOptions } from '../../src/index'
import { FakeTransport } from '../helpers'
import {
  assertEveryToolCallAnswered,
  never,
  scriptedTool,
  sleep,
  waitFor,
} from './fakes'

/**
 * A speech to speech model that answers each turn with `Answer <n>`, one word
 * of voice and transcript every 10 ms. Told to, it calls a tool first.
 */
class ScriptedRealtime extends Realtime {
  public destroyed = false
  public cancels = 0
  /** Tool to call before the next answer */
  public toolNext?: string
  /** Delay between two words, in ms */
  public wordDelay = 10
  /** Never says its answers ended, as a model whose connection dropped */
  public neverEnds = false
  private turns = 0
  private answers = 0
  private timers = new Set<ReturnType<typeof setTimeout>>()

  constructor(options: Partial<RealtimeOptions> = {}) {
    super({ systemPrompt: 'You are a test', ...options })
  }

  protected appendAudio() {}
  protected openTurn() {}
  protected clearTurn() {}
  protected updateTools() {}
  protected injectMessage() {}

  protected closeTurn() {
    this.addUserTranscript(`Turn ${this.turns++}`)
    this.commitUserTranscript()
    const tool = this.toolNext
    this.toolNext = undefined
    if (!tool) return this.speakWords(`Answer ${this.answers++}`)
    this.runTool({
      role: 'tool_call',
      toolCallId: `call_${this.turns}`,
      toolName: tool,
      parameters: '{}',
    }).then(() => this.speakWords(`Answer ${this.answers++}`))
  }

  protected generate() {
    this.speakWords(`Answer ${this.answers++}`)
  }

  protected speakText(text: string) {
    this.speakWords(text)
  }

  protected cancelAnswer() {
    this.cancels++
    this.timers.forEach(clearTimeout)
    this.timers.clear()
  }

  destroy() {
    this.destroyed = true
    this.cancelAnswer()
    super.destroy()
  }

  private speakWords(text: string) {
    const words = `${text} and a few more words.`.split(/(?<= )/)
    words.forEach((word, index) => {
      const timer = setTimeout(
        () => {
          this.timers.delete(timer)
          this.emitAudio(Buffer.alloc(640))
          this.addAnswerTranscript(word)
          if (index === words.length - 1 && !this.neverEnds) this.endAnswer()
        },
        this.wordDelay * (index + 1)
      )
      this.timers.add(timer)
    })
  }
}

function startCall(realtime = new ScriptedRealtime()) {
  const transport = new FakeTransport()
  const server = new MicdropServer(transport, { realtime })
  const audioBytes = () =>
    transport.audio.reduce((sum, { audio }) => sum + audio.length, 0)
  const say = () => {
    transport.command('StartSpeaking')
    for (let i = 0; i < 5; i++) transport.emit('Audio', Buffer.alloc(320))
    transport.command('StopSpeaking')
  }
  const conversation = () =>
    server.conversation.flatMap((message) =>
      'content' in message && message.role !== 'system'
        ? [`${message.role}: ${message.content}`]
        : []
    )
  return { transport, server, realtime, audioBytes, say, conversation }
}

/** The same guarantees, with a speech to speech model in place of the chain */
describe('Scenario: a speech to speech model', () => {
  it('answers a turn in its own voice, transcripts in order', async () => {
    const call = startCall()
    call.say()
    await waitFor(() => call.conversation().length === 2, 'the answer')
    assert.deepEqual(call.conversation(), [
      'user: Turn 0',
      'assistant: Answer 0 and a few more words.',
    ])
  })

  it('stops speaking when the user talks over it, and answers the new turn', async () => {
    const call = startCall()
    call.realtime.wordDelay = 40
    call.say()
    await waitFor(() => call.audioBytes() > 0, 'the voice')

    call.transport.command('StartSpeaking')
    const audioAtInterruption = call.audioBytes()
    await sleep(100)
    assert.equal(call.audioBytes(), audioAtInterruption)
    assert.equal(call.realtime.cancels, 1)

    for (let i = 0; i < 5; i++) call.transport.emit('Audio', Buffer.alloc(320))
    call.transport.command('StopSpeaking')
    await waitFor(
      () =>
        call
          .conversation()
          .includes('assistant: Answer 1 and a few more words.'),
      'the answer to the new turn'
    )
    // What the user heard of the interrupted answer is kept
    assert.match(call.conversation()[1], /^assistant: Answer/)
  })

  it('stops speaking when the user mutes, and answers the next turn', async () => {
    const call = startCall()
    call.realtime.wordDelay = 40
    call.say()
    await waitFor(() => call.audioBytes() > 0, 'the voice')
    call.transport.command('Mute')
    const audioAtMute = call.audioBytes()
    await sleep(100)
    assert.equal(call.audioBytes(), audioAtMute)

    call.say()
    await waitFor(
      () =>
        call
          .conversation()
          .includes('assistant: Answer 1 and a few more words.'),
      'the answer to the next turn'
    )
  })

  it('hands the error of a tool that throws to the model, which answers', async () => {
    const tool = scriptedTool('book', () => {
      throw new Error('No table left')
    })
    const call = startCall(new ScriptedRealtime({ tools: [tool] }))
    call.realtime.toolNext = 'book'
    call.say()
    await waitFor(
      () =>
        call
          .conversation()
          .includes('assistant: Answer 0 and a few more words.'),
      'the answer'
    )
    assertEveryToolCallAnswered({ server: call.server } as any)
  })

  it('gives up on a tool past its timeout, and the model answers', async () => {
    const tool = scriptedTool('search', () => never(), { timeout: 100 })
    const call = startCall(new ScriptedRealtime({ tools: [tool] }))
    call.realtime.toolNext = 'search'
    call.say()
    await waitFor(
      () =>
        call
          .conversation()
          .includes('assistant: Answer 0 and a few more words.'),
      'the answer'
    )
    assertEveryToolCallAnswered({ server: call.server } as any)
  })

  it('releases the model when the user hangs up mid-answer', async () => {
    const call = startCall()
    let ended = false
    call.server.on('End', () => (ended = true))
    call.say()
    await waitFor(() => call.audioBytes() > 0, 'the voice')

    call.transport.close(1000, 'The user hung up')
    assert.ok(ended)
    assert.ok(call.realtime.destroyed)
    const audio = call.audioBytes()
    const messages = call.transport.messages.length
    await sleep(200)
    assert.equal(call.audioBytes(), audio, 'no voice after the end')
    assert.equal(
      call.transport.messages.length,
      messages,
      'no message after the end'
    )
  })

  it('counts as busy while it answers, and while a tool it called runs', async () => {
    let finish = () => {}
    const tool = scriptedTool(
      'search',
      () => new Promise<string>((resolve) => (finish = () => resolve('done')))
    )
    const call = startCall(new ScriptedRealtime({ tools: [tool] }))
    call.realtime.toolNext = 'search'
    call.say()
    await waitFor(() => tool.calls === 1, 'the tool')
    await sleep(50)
    assert.ok(call.server.isBusy, 'busy while the tool runs')
    finish()
    await waitFor(() => call.audioBytes() > 0, 'the voice')
    assert.ok(call.server.isBusy, 'busy while it answers')
    await waitFor(() => call.conversation().length === 2, 'the answer')
    assert.equal(call.server.isBusy, false)
  })

  it('closes an answer the model never ends, after its stall timeout', async () => {
    const call = startCall(new ScriptedRealtime({ stallTimeout: 100 }))
    call.realtime.neverEnds = true
    call.say()
    await waitFor(() => call.audioBytes() > 0, 'the voice')
    assert.ok(call.server.isBusy)
    await waitFor(() => call.conversation().length === 2, 'the answer', 1000)
    assert.deepEqual(call.conversation(), [
      'user: Turn 0',
      'assistant: Answer 0 and a few more words.',
    ])
    assert.equal(call.server.isBusy, false)
  })
})
