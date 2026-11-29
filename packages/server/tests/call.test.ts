import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  dtmfInput,
  idleTimeout,
  MicdropServer,
  MockAgent,
} from '../src/index'
import { CountingSTT, FakeTransport, ToneTTS, waitFor } from './helpers'

/** Plays one turn of the user, as a client that detects turns sends it */
async function userTurn(transport: FakeTransport, seconds = 0.2) {
  transport.command('StartSpeaking')
  await transport.play(seconds, true)
  transport.command('StopSpeaking')
}

function createServer(
  transport: FakeTransport,
  agent: Agent = new MockAgent(),
  firstMessage?: string
) {
  return new MicdropServer(transport, {
    firstMessage,
    agent,
    stt: new CountingSTT(),
    tts: new ToneTTS(),
  })
}

describe('MicdropServer call controls', () => {
  it('announces the turns of the user, whoever detects them', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    const events: string[] = []
    server.on('UserStartSpeaking', () => events.push('start'))
    server.on('UserStopSpeaking', () => events.push('stop'))
    await userTurn(transport)
    assert.deepEqual(events, ['start', 'stop'])
    server.close()
  })

  it('says a text and records it once, with or without an agent', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    server.say('Hold on please')
    await waitFor(() => transport.audio.length > 0, 'the voice')
    assert.deepEqual(transport.conversation, ['assistant: Hold on please'])
    server.close()

    const textOnly = new FakeTransport()
    const passive = new MicdropServer(textOnly, { stt: new CountingSTT() })
    passive.say('Hold on please')
    await waitFor(() => textOnly.conversation.length > 0, 'the message')
    assert.deepEqual(textOnly.conversation, ['assistant: Hold on please'])
    passive.close()
  })

  it('runs an action of the agent once its answer has been played', async () => {
    const order: string[] = []
    let given: MicdropServer | undefined
    class ActingAgent extends Agent {
      constructor() {
        super({ systemPrompt: '' })
      }
      protected async generateAnswer(stream: PassThrough) {
        stream.write('Let me transfer you now.')
        this.addAssistantMessage('Let me transfer you now.')
        this.afterAnswer((server) => {
          order.push('action')
          given = server
        })
      }
    }
    const transport = new FakeTransport()
    const server = createServer(transport, new ActingAgent())
    transport.waitForPlayback = async () => {
      order.push(`played ${transport.audio.length > 0}`)
    }
    await userTurn(transport)
    await waitFor(() => order.includes('action'), 'the action', 5000)
    assert.deepEqual(order, ['played true', 'action'])
    assert.equal(given, server)
    server.close()
  })

  it('ends the call from the server, as the agent does', () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    server.endCall()
    assert.equal(transport.count('EndCall'), 1)
    server.close()
  })
})

describe('idleTimeout', () => {
  it('waits while an action of the agent runs, such as a transfer that rings', async () => {
    let finish: (() => void) | undefined
    class TransferringAgent extends Agent {
      constructor() {
        super({ systemPrompt: '' })
      }
      protected async generateAnswer(stream: PassThrough) {
        stream.write('Let me get someone.')
        this.addAssistantMessage('Let me get someone.')
        this.afterAnswer(
          () => new Promise<void>((resolve) => (finish = resolve))
        )
      }
    }
    const transport = new FakeTransport()
    const server = createServer(transport, new TransferringAgent())
    const attempts: number[] = []
    idleTimeout(server, {
      timeout: 200,
      onIdle: (attempt) => {
        attempts.push(attempt)
        return false
      },
    })
    await userTurn(transport)
    await waitFor(() => !!finish, 'the action', 5000)
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.deepEqual(attempts, [], 'no check in while the action runs')
    finish!()
    await waitFor(() => attempts.length > 0, 'the check in', 5000)
    server.close()
  })

  it('checks in after the silence, then says goodbye and ends the call', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport, new MockAgent(), 'Hello there')
    const attempts: number[] = []
    idleTimeout(server, {
      timeout: 300,
      prompts: ['Are you still there?', 'Hello?'],
      goodbye: 'Goodbye!',
      onIdle: (attempt) => {
        attempts.push(attempt)
      },
    })
    await waitFor(() => transport.count('EndCall') === 1, 'the end', 5000)
    assert.deepEqual(transport.conversation, [
      'assistant: Hello there',
      'assistant: Are you still there?',
      'assistant: Hello?',
      'assistant: Goodbye!',
    ])
    assert.deepEqual(attempts, [1, 2, 3])
    server.close()
  })

  it('counts the silence from the end of the voice, not from its start', async () => {
    const transport = new FakeTransport()
    // Ten words, a second of voice, which the timeout is shorter than
    const server = createServer(
      transport,
      new MockAgent(),
      'One two three four five six seven eight nine ten'
    )
    const start = Date.now()
    let firstPrompt = 0
    idleTimeout(server, {
      timeout: 300,
      onIdle: () => {
        firstPrompt ||= Date.now() - start
        return false
      },
    })
    await waitFor(() => firstPrompt > 0, 'the prompt', 5000)
    assert.ok(firstPrompt >= 1250, `prompted after ${firstPrompt} ms`)
    server.close()
  })

  it('starts over when the user speaks', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    const attempts: number[] = []
    idleTimeout(server, {
      timeout: 250,
      onIdle: (attempt) => {
        attempts.push(attempt)
        return false
      },
    })
    await waitFor(() => attempts.length === 1, 'the first prompt')
    await userTurn(transport)
    await waitFor(() => attempts.length === 2, 'the next prompt', 5000)
    assert.deepEqual(attempts, [1, 1])
    server.close()
  })

  it('lets the agent word the prompt', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    idleTimeout(server, { timeout: 200, prompts: { generate: true } })
    await waitFor(
      () => transport.conversation.includes('assistant: Assistant Message 0'),
      'the generated prompt'
    )
    assert.ok(
      transport.conversation.some((line) => line.startsWith('system: '))
    )
    server.close()
  })

  it('stops when asked, and refuses a timeout that is not one', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    let called = false
    const stop = idleTimeout(server, {
      timeout: 100,
      onIdle: () => {
        called = true
      },
    })
    stop()
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal(called, false)
    assert.throws(() => idleTimeout(server, { timeout: 0 }))
    server.close()
  })
})

describe('dtmfInput', () => {
  it('gathers the keys until the end key, then answers them', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    const inputs: string[] = []
    dtmfInput(server, { onInput: (digits) => void inputs.push(digits) })
    for (const digit of ['1', '2', '3', '#']) transport.emit('Dtmf', digit)
    assert.deepEqual(inputs, ['123'])
    await waitFor(() => transport.conversation.length === 2, 'the answer')
    assert.deepEqual(transport.conversation, [
      'user: The user typed 123 on the keypad.',
      'assistant: Assistant Message 0',
    ])
    assert.deepEqual((server.conversation[1] as any).metadata, { dtmf: '123' })
    server.close()
  })

  it('ends an input after a pause, or a count of digits', async () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    const inputs: string[] = []
    dtmfInput(server, {
      timeout: 100,
      maxDigits: 3,
      answer: false,
      onInput: (digits) => void inputs.push(digits),
    })
    transport.emit('Dtmf', '4')
    transport.emit('Dtmf', '2')
    await waitFor(() => inputs.length === 1, 'the pause')
    for (const digit of ['7', '8', '9', '0']) transport.emit('Dtmf', digit)
    assert.deepEqual(inputs, ['42', '789'])
    assert.deepEqual(transport.conversation, [])
    server.close()
  })

  it('stops the assistant when the user starts typing', () => {
    const transport = new FakeTransport()
    const server = createServer(transport)
    dtmfInput(server, { answer: false })
    transport.emit('Dtmf', '1')
    transport.emit('Dtmf', '2')
    assert.equal(transport.clears, 1)
    server.close()
  })
})
