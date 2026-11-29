import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  FallbackAgent,
  handoffConversation,
  handoffTool,
  MicdropServer,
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

function startCall(agent: Agent) {
  const transport = new FakeTransport()
  const stt = new TestSTT()
  const tts = new TestTTS()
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
