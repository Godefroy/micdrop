import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  FallbackAgent,
  handoffTool,
  MicdropServer,
  MicdropTurnMetrics,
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

/** Says its words, reports its usage, then calls the tool it is told to */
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
    this.reportUsage({ inputTokens: 10, outputTokens: 1 })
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
  const turns: MicdropTurnMetrics[] = []
  server.on('Metrics', (metrics) => turns.push(metrics))
  return { transport, stt, tts, server, turns }
}

async function speak(transport: FakeTransport, stt: TestSTT, text: string) {
  await new Promise((resolve) => setImmediate(resolve))
  transport.command('StartSpeaking')
  transport.pushAudio(new Float32Array(320))
  transport.command('StopSpeaking')
  stt.hear(text)
}

describe('Handoff and metrics', () => {
  it('measures a silent handoff as one turn of the user', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const triage = new ScriptedAgent('Route', '', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const { transport, stt, tts, server, turns } = startCall(triage)

    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'About my invoice')
    await waitFor(() => tts.spoken.length === 1, 'the answer of billing')
    // Once the voice has played out, so the turn ends on its own
    await waitFor(
      () => turns.some((turn) => turn.trigger === 'user'),
      'the turn to be measured'
    )
    server.close()

    const userTurns = turns.filter((turn) => turn.trigger === 'user')
    assert.equal(userTurns.length, 1)
    const [turn] = userTurns
    assert.notEqual(turn.latency.total, undefined)
    assert.equal(turn.interrupted, false)
    // What both agents consumed for it
    assert.equal(turn.usage.inputTokens, 20)
  })
})

describe('Handoff and its history', () => {
  it('answers when the history kept ends on the question', async () => {
    const billing = new ScriptedAgent('Billing', 'Billing here.')
    const triage = new ScriptedAgent('Route', '', [
      handoffTool({
        name: 'billing',
        to: billing,
        // Leaves the tool calls of the agent handing over behind
        history: (items) =>
          items.filter(
            (item) => item.role === 'user' || item.role === 'assistant'
          ),
      }),
    ])
    const { transport, stt, tts } = startCall(triage)

    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'About my invoice')
    await waitFor(() => tts.spoken.length === 1, 'the answer of billing')
    assert.deepEqual(tts.spoken, ['Billing here.'])
  })
})

describe('Handoff to a FallbackAgent', () => {
  it('gives the conversation to the agent answering', async () => {
    const child = new ScriptedAgent('Billing', 'Billing here.')
    const billing = new FallbackAgent({ factories: [() => child] })
    const triage = new ScriptedAgent('Route', '', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const { transport, stt, tts, server } = startCall(triage)

    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'About my invoice')
    await waitFor(() => tts.spoken.length === 1, 'the answer of billing')

    assert.equal(server.agent, billing)
    assert.equal(child.conversation, billing.conversation)
    assert.deepEqual(
      server.conversation.map((item) => item.role),
      ['system', 'user', 'tool_call', 'tool_result', 'assistant']
    )
  })
})
