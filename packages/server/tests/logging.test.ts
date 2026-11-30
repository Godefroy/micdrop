import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import {
  Agent,
  FallbackSTT,
  handoffTool,
  type LogEntry,
  Logger,
  MicdropServer,
  resetDeprecations,
  setDefaultLogger,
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
  speak(textStream: Readable) {
    textStream.on('data', () => {})
    textStream.on('end', () => this.emit('Audio', Buffer.alloc(64)))
  }

  cancel() {}
}

class TestAgent extends Agent {
  public callTool?: string

  constructor(
    private words = 'Hello.',
    tools: Agent['tools'] = []
  ) {
    super({ systemPrompt: 'Test', tools })
  }

  protected async generateAnswer(stream: PassThrough, signal: AbortSignal) {
    this.logger.debug('Thinking')
    stream.write(this.words)
    await new Promise((resolve) => setImmediate(resolve))
    if (signal.aborted) return
    this.addAssistantMessage(this.words)
    const toolName = this.callTool
    if (toolName) {
      this.callTool = undefined
      await this.executeTool({
        role: 'tool_call',
        toolCallId: 'call_1',
        toolName,
        parameters: '{}',
      })
    }
  }

  /** Logs the way custom agents did before levels */
  legacyLog(...message: any[]) {
    this.log(...message)
  }
}

function collect(level: Logger['level'] = 'trace') {
  const entries: LogEntry[] = []
  const logger = new Logger({ level, output: (entry) => entries.push(entry) })
  return { logger, entries }
}

async function speak(transport: FakeTransport, stt: TestSTT, text: string) {
  await new Promise((resolve) => setImmediate(resolve))
  transport.command('StartSpeaking')
  transport.pushAudio(new Float32Array(320))
  transport.command('StopSpeaking')
  stt.hear(text)
}

const scopeOf = (entry: LogEntry) =>
  [entry.fields.component, entry.fields.provider].filter(Boolean).join('/')

describe('Logging of a call', () => {
  afterEach(() => setDefaultLogger(undefined))

  it('gives every component the call id and its own scope', async () => {
    const { logger, entries } = collect()
    const transport = new FakeTransport()
    const stt = new TestSTT()
    const agent = new TestAgent()
    const tts = new TestTTS()
    const server = new MicdropServer(transport, {
      stt,
      agent,
      tts,
      logger,
      callId: 'call-1',
    })
    assert.equal(server.callId, 'call-1')

    await speak(transport, stt, 'Hi')
    await waitFor(() => transport.audio.length > 0, 'the answer')

    assert.ok(entries.every((entry) => entry.fields.callId === 'call-1'))
    const scopes = new Set(entries.map(scopeOf))
    assert.ok(scopes.has('server'))
    assert.ok(scopes.has('agent/TestAgent'))

    // Components log under the call from inside too
    assert.equal(stt.logger.fields.callId, 'call-1')
    assert.equal(tts.logger.fields.provider, 'TestTTS')
    assert.equal(transport.logger.fields.component, 'transport')
    assert.equal(transport.logger.fields.callId, 'call-1')
    server.close()
  })

  it('logs the call, turn by turn, at info level', async () => {
    const { logger, entries } = collect('info')
    const transport = new FakeTransport()
    const stt = new TestSTT()
    const server = new MicdropServer(transport, {
      stt,
      agent: new TestAgent('Hello there.'),
      tts: new TestTTS(),
      logger,
    })
    await speak(transport, stt, 'Hi')
    await waitFor(() => transport.audio.length > 0, 'the answer')
    server.close()

    const messages = entries.map((entry) => entry.message)
    assert.equal(messages[0], 'Call started')
    assert.deepEqual(entries[0].fields, {
      callId: server.callId,
      component: 'server',
      transport: 'FakeTransport',
      stt: 'TestSTT',
      agent: 'TestAgent',
      tts: 'TestTTS',
    })
    for (const expected of [
      'User started speaking',
      'User stopped speaking',
      'User',
      'Assistant',
      'Call ended',
    ]) {
      assert.ok(messages.includes(expected), `${expected} in ${messages}`)
    }
    const user = entries.find((entry) => entry.message === 'User')
    assert.equal(user?.fields.text, 'Hi')
    assert.ok(entries.every((entry) => entry.level !== 'trace'))
  })

  it('logs each audio chunk at trace level only', async () => {
    const { logger, entries } = collect('trace')
    const transport = new FakeTransport()
    const stt = new TestSTT()
    const server = new MicdropServer(transport, {
      stt,
      agent: new TestAgent(),
      tts: new TestTTS(),
      logger,
    })
    await speak(transport, stt, 'Hi')
    await waitFor(() => transport.audio.length > 0, 'the answer')
    server.close()
    const chunks = entries.filter((entry) =>
      ['User audio', 'Assistant audio'].includes(entry.message)
    )
    assert.ok(chunks.length >= 2)
    assert.ok(chunks.every((entry) => entry.level === 'trace'))
  })

  it('logs the agent a handoff brings in under the call', async () => {
    const { logger, entries } = collect()
    const billing = new TestAgent('Billing here.')
    const triage = new TestAgent('Transferring.', [
      handoffTool({ name: 'billing', to: billing }),
    ])
    const transport = new FakeTransport()
    const stt = new TestSTT()
    const server = new MicdropServer(transport, {
      stt,
      agent: triage,
      tts: new TestTTS(),
      logger,
    })
    triage.callTool = 'transfer_to_billing'
    await speak(transport, stt, 'My invoice')
    await waitFor(() => server.agent === billing, 'the handoff')
    assert.equal(billing.logger.fields.callId, server.callId)
    const handoff = entries.find(
      (entry) =>
        entry.message === 'Handoff' && entry.fields.component === 'pipeline'
    )
    assert.equal(handoff?.level, 'info')
    assert.equal(handoff?.fields.to, 'TestAgent')
    server.close()
  })

  it('logs every provider of a FallbackSTT under the call', () => {
    const { logger } = collect()
    const inner: TestSTT[] = []
    const fallback = new FallbackSTT({
      factories: [
        () => {
          const stt = new TestSTT()
          inner.push(stt)
          return stt
        },
        () => {
          const stt = new TestSTT()
          inner.push(stt)
          return stt
        },
      ],
    })
    const server = new MicdropServer(new FakeTransport(), {
      stt: fallback,
      logger,
    })
    assert.equal(inner[0].logger.fields.callId, server.callId)
    inner[0].emit('Failed', [])
    assert.equal(inner.length, 2)
    assert.equal(inner[1].logger.fields.callId, server.callId)
    assert.equal(inner[1].logger.fields.provider, 'TestSTT')
    server.close()
  })

  it('keeps a logger set by hand on a component', () => {
    const call = collect()
    const own = collect()
    const agent = new TestAgent()
    agent.logger = own.logger
    const server = new MicdropServer(new FakeTransport(), {
      stt: new TestSTT(),
      agent,
      logger: call.logger,
    })
    agent.logger.info('Mine')
    assert.equal(own.entries.length, 1)
    assert.equal(own.entries[0].fields.component, 'agent')
    assert.ok(call.entries.every((entry) => entry.message !== 'Mine'))
    server.close()
  })

  it('logs through the default logger without a logger in the config', () => {
    const { logger, entries } = collect('info')
    setDefaultLogger(logger)
    const server = new MicdropServer(new FakeTransport(), {
      stt: new TestSTT(),
    })
    assert.equal(entries[0].message, 'Call started')
    assert.equal(entries[0].fields.callId, server.callId)
    server.close()
  })

  it('takes a pino-like logger as it is', () => {
    const calls: unknown[][] = []
    const record =
      (level: string) =>
      (...args: unknown[]) =>
        calls.push([level, ...args])
    const pino = {
      levelVal: 30,
      bindings: () => ({}),
      isLevelEnabled: (level: string) =>
        ['info', 'warn', 'error'].includes(level),
      trace: record('trace'),
      debug: record('debug'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
    }
    const server = new MicdropServer(new FakeTransport(), {
      stt: new TestSTT(),
      logger: pino,
      callId: 'p1',
    })
    assert.deepEqual(calls[0], [
      'info',
      {
        callId: 'p1',
        component: 'server',
        transport: 'FakeTransport',
        stt: 'TestSTT',
        agent: 'none',
        tts: 'none',
      },
      'Call started',
    ])
    assert.ok(calls.every((call) => call[0] !== 'debug'))
    server.close()
  })
})

describe('Logging as it was before levels', () => {
  afterEach(() => setDefaultLogger(undefined))

  it('still takes a Logger set on the server, and hands it to the components', async () => {
    const lines: unknown[][] = []
    class Capturing extends Logger {
      log(...message: unknown[]) {
        lines.push(message)
      }
    }
    const transport = new FakeTransport()
    const stt = new TestSTT()
    const agent = new TestAgent()
    const server = new MicdropServer(transport, { stt, agent })
    server.logger = new Capturing('MicdropServer')
    assert.equal(agent.logger.fields.callId, server.callId)
    agent.legacyLog('Custom line', { answer: 42 })
    assert.deepEqual(lines.at(-1), ['Custom line', { answer: 42 }])
    server.close()
  })

  it('still takes an object with a log method on a component', () => {
    const lines: unknown[][] = []
    const agent = new TestAgent()
    agent.logger = { log: (...message: unknown[]) => lines.push(message) }
    agent.legacyLog('Connected')
    agent.logger.warn('Slow', { ms: 900 })
    assert.deepEqual(lines, [['Connected'], ['Slow', { ms: 900 }]])
  })
})

describe('Deprecation warnings', () => {
  afterEach(() => {
    setDefaultLogger(undefined)
    resetDeprecations()
  })

  it('warns once per process for a deprecated form of the config', () => {
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    for (let i = 0; i < 2; i++) {
      new MicdropServer(new FakeTransport(), {
        stt: new TestSTT(),
        turnMaxWait: 1000,
        logger: false,
      }).close()
    }
    const warnings = entries.filter(
      (entry) => entry.fields.deprecation === 'config.turnMaxWait'
    )
    assert.equal(warnings.length, 1)
    assert.match(warnings[0].message, /turns\.maxWait/)
  })

  it('warns for the socket getter and the logger setter of the server', () => {
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    const server = new MicdropServer(new FakeTransport(), {
      stt: new TestSTT(),
      logger: false,
    })
    server.socket
    server.logger = false
    const keys = entries.map((entry) => entry.fields.deprecation)
    assert.ok(keys.includes('server.socket'))
    assert.ok(keys.includes('server.logger ='))
    server.close()
  })
})
