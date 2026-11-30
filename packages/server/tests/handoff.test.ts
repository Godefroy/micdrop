import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  FallbackAgent,
  handoffConversation,
  handoffTool,
  type MicdropConversation,
  MicdropRecorder,
  MicdropServer,
  type MicdropTurnContent,
  STT,
  TTS,
} from '../src/index'
import { FakeTransport, waitFor } from './helpers'

class TestSTT extends STT {
  transcribe(audioStream: Readable) {
    audioStream.on('data', () => {})
  }

  hear(transcript: string) {
    this.emit('Transcript', transcript)
  }
}

class TestTTS extends TTS {
  public spoken: string[] = []

  speak(textStream: Readable) {
    let text = ''
    textStream.on('data', (chunk: Buffer) => (text += chunk.toString()))
    textStream.on('end', () => {
      this.spoken.push(text)
      this.emit('Audio', Buffer.alloc(64))
    })
  }

  cancel() {}
}

/**
 * Says its words, then calls the tool it is told to call, if any, and stops
 * there when the tool skips the answer, as a real agent does
 */
class ScriptedAgent extends Agent {
  public answers = 0
  public callTool?: string

  constructor(
    systemPrompt: string,
    private words = '',
    tools: Agent['tools'] = []
  ) {
    super({ systemPrompt, tools })
  }

  protected async generateAnswer(stream: PassThrough, signal: AbortSignal) {
    this.answers++
    if (this.words) stream.write(this.words)
    await new Promise((resolve) => setImmediate(resolve))
    if (signal.aborted) return
    if (this.words) this.addAssistantMessage(this.words)
    const toolName = this.callTool
    if (toolName) {
      this.callTool = undefined
      const result = await this.executeTool({
        role: 'tool_call',
        toolCallId: `call_${this.answers}`,
        toolName,
        parameters: '{}',
      })
      if (result.skipAnswer) return
    }
  }
}

/** Sends its voice as soon as it gets text, as a streaming voice does */
class EagerTTS extends TestTTS {
  speak(textStream: Readable) {
    textStream.once('data', () => this.emit('Audio', Buffer.alloc(64)))
    super.speak(textStream)
  }
}

function startCall(agent: Agent, tts = new TestTTS()) {
  const transport = new FakeTransport()
  const stt = new TestSTT()
  const server = new MicdropServer(transport, { stt, agent, tts })
  return { transport, stt, tts, server }
}

/** SkipAnswer sent after the user spoke, the one opening a call aside */
function skippedAnswers(transport: FakeTransport) {
  const start = transport.types.indexOf('Message')
  return transport.types.slice(start).filter((type) => type === 'SkipAnswer')
    .length
}

async function speak(transport: FakeTransport, stt: TestSTT, text: string) {
  // After the server opened the call
  await new Promise((resolve) => setImmediate(resolve))
  transport.command('StartSpeaking')
  transport.pushAudio(new Float32Array(320))
  transport.command('StopSpeaking')
  stt.hear(text)
}

describe('handoffTool', () => {
  it('names the tool after the agent and skips the answer', () => {
    const tool = handoffTool({ name: 'billing', to: new ScriptedAgent('B') })
    assert.equal(tool.name, 'transfer_to_billing')
    assert.equal(tool.description, 'Transfer the call to billing')
    assert.equal(tool.skipAnswer, true)
  })

  it('builds the conversation of the next agent behind its own prompt', () => {
    const conversation = handoffConversation(
      [
        { role: 'system', content: 'Route' },
        { role: 'user', content: 'My invoice' },
      ],
      [
        { role: 'system', content: 'Billing' },
        { role: 'user', content: 'Old' },
      ]
    )
    assert.deepEqual(conversation, [
      { role: 'system', content: 'Billing' },
      { role: 'user', content: 'My invoice' },
    ])
  })
})

describe('Handoff in a call', () => {
  it('hands the turn to the next agent, which answers it', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const triage = new ScriptedAgent('Route', 'Let me transfer you.', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const { transport, stt, tts, server } = startCall(triage)

    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'About my invoice')
    await waitFor(() => tts.spoken.length === 2, 'both answers')

    assert.deepEqual(tts.spoken, ['Let me transfer you.', 'Billing here.'])
    assert.equal(server.agent, billing)
    assert.equal(billing.answers, 1)
    assert.deepEqual(
      billing.conversation.map((item) => item.role),
      ['system', 'user', 'assistant', 'tool_call', 'tool_result', 'assistant']
    )
    assert.deepEqual(billing.conversation[0], {
      role: 'system',
      content: 'Billing',
    })
    // The messages of the next agent reach the far end
    assert.deepEqual(transport.conversation, [
      'user: About my invoice',
      'assistant: Let me transfer you.',
      'assistant: Billing here.',
    ])
    assert.equal(skippedAnswers(transport), 0)
    // Its next turns go to the next agent
    await speak(transport, stt, 'Thanks')
    await waitFor(() => billing.answers === 2, 'the next answer')
    assert.equal(triage.answers, 1)
  })

  it('hands over silently when the agent said nothing', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const triage = new ScriptedAgent('Route', '', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const { transport, stt, tts } = startCall(triage)

    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'About my invoice')
    await waitFor(() => tts.spoken.length === 1, 'the answer of billing')
    assert.deepEqual(tts.spoken, ['Billing here.'])
    assert.equal(skippedAnswers(transport), 0)
  })

  it('lets two agents hand over to each other', async () => {
    let triage: ScriptedAgent
    const billing = new ScriptedAgent('Billing', 'Billing here.', [
      handoffTool({ name: 'reception', to: () => triage }),
    ])
    triage = new ScriptedAgent('Route', 'Reception.', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const { transport, stt, server } = startCall(triage)

    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'Invoice')
    await waitFor(() => server.agent === billing && !billing.isAnswering, '1')
    billing.callTool = 'transfer_to_reception'
    await speak(transport, stt, 'Something else')
    await waitFor(() => server.agent === triage && triage.answers === 2, '2')
    assert.equal(triage.conversation[0].role, 'system')
    assert.equal((triage.conversation[0] as any).content, 'Route')
    assert.equal(
      triage.conversation.filter((item) => item.role === 'system').length,
      1
    )
  })

  it('hands over programmatically, without answering if told so', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const triage = new ScriptedAgent('Route', 'Reception.')
    const { server, tts } = startCall(triage)

    server.agent.handoff(billing, {
      answer: false,
      history: (items) => items.slice(-1),
    })
    assert.equal(server.agent, billing)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(billing.answers, 0)
    assert.deepEqual(tts.spoken, [])
  })

  it('waits for the user when the answer was cancelled', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const triage = new ScriptedAgent('Route', 'Reception.')
    triage.answer()
    triage.handoff(billing)
    const events: any[] = []
    triage.on('Handoff', (handoff) => events.push(handoff))
    triage.cancel()
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(events.length, 1)
    assert.equal(events[0].to, billing)
    assert.equal(events[0].answer, false)
  })

  it('goes through a FallbackAgent', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const child = new ScriptedAgent('Route', 'Transferring.', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const fallback = new FallbackAgent({ factories: [() => child] })
    const { transport, stt, tts, server } = startCall(fallback)

    child.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'Invoice')
    await waitFor(() => tts.spoken.length === 2, 'both answers')
    assert.equal(server.agent, billing)
    assert.deepEqual(tts.spoken, ['Transferring.', 'Billing here.'])
  })

  it('refuses a handoff to the agent itself', () => {
    const agent = new ScriptedAgent('A')
    assert.throws(() => agent.handoff(agent))
  })
})

/**
 * A triage agent handing over to a billing agent whose conversation is not
 * aligned with its own: the history keeps only the last item, and billing
 * has a second system message at its head
 */
function misalignedHandoff(answer: boolean) {
  const billing = new ScriptedAgent('Billing', 'Billing here.')
  billing.conversation.push({ role: 'system', content: 'Policy' })
  const triage = new ScriptedAgent('Route', 'Let me transfer you.', [
    handoffTool({
      name: 'billing',
      to: billing,
      answer,
      history: (items) => items.slice(-1),
    }),
  ])
  triage.callTool = 'transfer_to_billing'
  // Its voice going out before the handoff, the answer of billing opens a
  // turn of its own
  return { billing, triage, ...startCall(triage, new EagerTTS()) }
}

function textOf(conversation: MicdropConversation) {
  return conversation.map((item) =>
    'content' in item ? `${item.role}: ${item.content}` : item.role
  )
}

describe('Messages after a handoff', () => {
  it('records the audio of a message on that message', async () => {
    const { triage, billing, transport, stt, tts, server } =
      misalignedHandoff(false)
    const recorder = new MicdropRecorder(server)

    await speak(transport, stt, 'About my invoice')
    await waitFor(
      () => server.agent === billing && tts.spoken.length === 1,
      'the handoff'
    )
    // The user speaking again closes the recording of the answer
    await speak(transport, stt, 'Hello?')
    await waitFor(
      () => recorder.getAudioMessages().length === 3,
      'three recordings'
    )

    const [question, answer, followUp] = recorder.getAudioMessages()
    const said = triage.conversation.find((item) => item.role === 'assistant')
    assert.equal(answer.role, 'assistant')
    assert.equal(answer.message, said)
    assert.equal(answer.content, 'Let me transfer you.')
    assert.equal(question.message.content, 'About my invoice')
    assert.equal(question.content, 'About my invoice')
    // The history left the answer out of the conversation of billing
    assert.equal(server.conversation.indexOf(answer.message), -1)
    assert.equal(followUp.content, 'Hello?')
    assert.equal(
      server.conversation.indexOf(followUp.message),
      server.conversation.length - 1
    )
    recorder.destroy()
  })

  it('reports what each agent read and wrote for its answer', async () => {
    const { transport, stt, tts, server } = misalignedHandoff(true)
    const contents: (MicdropTurnContent | undefined)[] = []
    server.on('Metrics', (_metrics, content) => contents.push(content))

    await speak(transport, stt, 'About my invoice')
    await waitFor(() => tts.spoken.length === 2, 'both answers')
    transport.close()
    await waitFor(() => contents.length === 2, 'both turns')

    const [triageTurn, billingTurn] = contents
    assert.deepEqual(textOf(triageTurn!.input), [
      'system: Route',
      'user: About my invoice',
    ])
    assert.deepEqual(textOf(triageTurn!.output), [
      'assistant: Let me transfer you.',
      'tool_call',
      'tool_result',
    ])
    assert.deepEqual(textOf(billingTurn!.input), [
      'system: Billing',
      'system: Policy',
      'tool_result',
    ])
    assert.deepEqual(textOf(billingTurn!.output), ['assistant: Billing here.'])
  })
})
