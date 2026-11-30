import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import {
  ComponentLogger,
  deprecate,
  envLevel,
  formatLine,
  fromArgs,
  getDefaultLogger,
  type LogEntry,
  Logger,
  resetDeprecations,
  setDefaultLogger,
  toLogger,
} from '../src/log'

function collect(level: Logger['level'] = 'trace') {
  const entries: LogEntry[] = []
  const logger = new Logger({ level, output: (entry) => entries.push(entry) })
  return { logger, entries }
}

describe('Logger', () => {
  it('drops the lines below its level', () => {
    const { logger, entries } = collect('info')
    logger.trace('chunk')
    logger.debug('step')
    logger.info('turn')
    logger.warn('slow')
    logger.error('failed')
    assert.deepEqual(
      entries.map((entry) => entry.level),
      ['info', 'warn', 'error']
    )
  })

  it('logs nothing when silent', () => {
    const { logger, entries } = collect('silent')
    logger.error('failed')
    assert.equal(entries.length, 0)
    assert.equal(logger.isEnabled('error'), false)
  })

  it('carries a message and its fields', () => {
    const { logger, entries } = collect()
    logger.info('Transcript', { text: 'Hello' })
    assert.equal(entries[0].message, 'Transcript')
    assert.deepEqual(entries[0].fields, { text: 'Hello' })
    assert.equal(typeof entries[0].time, 'number')
  })

  it('adds the fields of its parents to the lines of a child', () => {
    const { logger, entries } = collect()
    const call = logger.child({ callId: 'abc' })
    const stt = call.child({ component: 'stt', provider: 'FakeSTT' })
    stt.debug('Connected', { attempt: 1 })
    assert.deepEqual(entries[0].fields, {
      callId: 'abc',
      component: 'stt',
      provider: 'FakeSTT',
      attempt: 1,
    })
  })

  it('lets a child override a field of its parent', () => {
    const { logger, entries } = collect()
    logger.child({ provider: 'A' }).child({ provider: 'B' }).info('x')
    assert.equal(entries[0].fields.provider, 'B')
  })

  it('passes fields added later to the children already created', () => {
    const { logger, entries } = collect()
    const call = logger.child({ callId: 'abc' })
    const agent = call.child({ component: 'agent' })
    call.addFields({ trace_id: 't1' })
    agent.info('Answer')
    assert.equal(entries[0].fields.trace_id, 't1')
  })

  it('shares its level with its children', () => {
    const { logger, entries } = collect('warn')
    const child = logger.child({ component: 'tts' })
    child.info('hidden')
    logger.level = 'debug'
    child.info('shown')
    assert.deepEqual(
      entries.map((entry) => entry.message),
      ['shown']
    )
  })

  it('refuses an unknown level', () => {
    const { logger } = collect()
    assert.throws(() => {
      logger.level = 'verbose' as any
    })
  })

  it('survives an output that throws', () => {
    const logger = new Logger({
      output: () => {
        throw new Error('disk full')
      },
    })
    assert.doesNotThrow(() => logger.error('failed'))
  })

  it('asks an output that knows its level before computing a line', () => {
    const written: string[] = []
    const logger = new Logger({
      output: {
        isEnabled: (level) => level !== 'trace',
        write: (entry) => written.push(entry.message),
      },
    })
    assert.equal(logger.level, 'trace')
    logger.trace('chunk')
    logger.debug('step')
    assert.deepEqual(written, ['step'])
  })
})

describe('Logger, as it was before levels', () => {
  it('still takes a name, and keeps every line from debug up', () => {
    const saved = process.env.MICDROP_LOG
    delete process.env.MICDROP_LOG
    try {
      const logger = new Logger('MicdropServer')
      assert.equal(logger.name, 'MicdropServer')
      assert.equal(logger.fields.name, 'MicdropServer')
      assert.equal(logger.level, 'debug')
    } finally {
      if (saved !== undefined) process.env.MICDROP_LOG = saved
    }
  })

  it('logs log() lines at debug level', () => {
    const { logger, entries } = collect()
    logger.log('Received chunk', 320)
    assert.equal(entries[0].level, 'debug')
    assert.equal(entries[0].message, 'Received chunk 320')
  })

  it('hands every line to a subclass overriding log()', () => {
    class Capturing extends Logger {
      lines: unknown[][] = []
      log(...message: unknown[]) {
        this.lines.push(message)
      }
    }
    const logger = new Capturing('Test')
    const error = new Error('boom')
    logger.child({ component: 'stt' }).warn('Failed', { error })
    logger.debug('Connected')
    logger.debug('Answer', { text: 'Hi' })
    assert.deepEqual(logger.lines, [
      ['Failed', error],
      ['Connected'],
      ['Answer', { text: 'Hi' }],
    ])
  })
})

describe('fromArgs', () => {
  it('takes the first string as the message', () => {
    assert.deepEqual(fromArgs(['Connected']), ['Connected', undefined])
  })

  it('merges objects into fields, and keeps errors under error', () => {
    const error = new Error('boom')
    assert.deepEqual(fromArgs(['Closed', { code: 1000 }, error]), [
      'Closed',
      { code: 1000, error },
    ])
  })

  it('appends primitives to the message', () => {
    assert.deepEqual(fromArgs(['Chunk', 320, 'bytes']), [
      'Chunk 320 bytes',
      undefined,
    ])
  })

  it('keeps other objects as args', () => {
    const buffer = new Uint8Array(2)
    assert.deepEqual(fromArgs(['Audio', buffer]), ['Audio', { args: [buffer] }])
  })
})

describe('toLogger', () => {
  it('turns true into an info logger and false into a silent one', () => {
    const saved = process.env.MICDROP_LOG
    delete process.env.MICDROP_LOG
    try {
      assert.equal(toLogger(true).level, 'info')
      assert.equal(toLogger(false).level, 'silent')
    } finally {
      if (saved !== undefined) process.env.MICDROP_LOG = saved
    }
  })

  it('turns a level into a console logger of that level', () => {
    assert.equal(toLogger('debug').level, 'debug')
    assert.throws(() => toLogger('loud' as any))
  })

  it('returns a Logger as it is', () => {
    const logger = new Logger()
    assert.equal(toLogger(logger), logger)
  })

  it('takes a function receiving each entry', () => {
    const entries: LogEntry[] = []
    const logger = toLogger((entry) => entries.push(entry))
    logger.info('Hello', { a: 1 })
    assert.equal(entries[0].message, 'Hello')
  })

  it('takes the options of a Logger', () => {
    const entries: LogEntry[] = []
    const logger = toLogger({
      level: 'warn',
      output: (entry) => entries.push(entry),
      fields: { app: 'demo' },
    })
    logger.info('hidden')
    logger.warn('shown')
    assert.deepEqual(entries[0].fields, { app: 'demo' })
    assert.equal(entries.length, 1)
  })

  it('calls a pino-like logger with its fields first', () => {
    const calls: unknown[][] = []
    const pino = {
      levelVal: 20,
      bindings: () => ({}),
      isLevelEnabled: (level: string) => level !== 'trace',
      trace: (...args: unknown[]) => calls.push(['trace', ...args]),
      debug: (...args: unknown[]) => calls.push(['debug', ...args]),
      info: (...args: unknown[]) => calls.push(['info', ...args]),
      warn: (...args: unknown[]) => calls.push(['warn', ...args]),
      error: (...args: unknown[]) => calls.push(['error', ...args]),
    }
    const logger = toLogger(pino).child({ callId: 'abc' })
    logger.trace('chunk')
    logger.info('Transcript', { text: 'Hi' })
    assert.deepEqual(calls, [
      ['info', { callId: 'abc', text: 'Hi' }, 'Transcript'],
    ])
  })

  it('calls a winston-like logger with its message first', () => {
    const calls: unknown[][] = []
    const winston = {
      isLevelEnabled: () => true,
      debug: (...args: unknown[]) => calls.push(['debug', ...args]),
      info: (...args: unknown[]) => calls.push(['info', ...args]),
      warn: (...args: unknown[]) => calls.push(['warn', ...args]),
      error: (...args: unknown[]) => calls.push(['error', ...args]),
    }
    const logger = toLogger(winston)
    logger.trace('chunk')
    logger.info('Call started')
    logger.warn('Slow', { ms: 900 })
    assert.deepEqual(calls, [
      ['debug', 'chunk'],
      ['info', 'Call started'],
      ['warn', 'Slow', { ms: 900 }],
    ])
  })

  it('logs to an object with only log(), without the context', () => {
    const lines: unknown[][] = []
    const logger = toLogger({ log: (...args: unknown[]) => lines.push(args) })
    assert.equal(logger.level, 'debug')
    logger
      .child({ callId: 'abc', component: 'stt' })
      .info('Transcript', { text: 'Hi' })
    assert.deepEqual(lines, [['Transcript', { text: 'Hi' }]])
  })

  it('takes the console as the compact console output', () => {
    assert.ok(toLogger(console) instanceof Logger)
  })
})

describe('envLevel', () => {
  let saved: string | undefined
  beforeEach(() => {
    saved = process.env.MICDROP_LOG
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.MICDROP_LOG
    else process.env.MICDROP_LOG = saved
  })

  it('reads MICDROP_LOG', () => {
    process.env.MICDROP_LOG = 'DEBUG'
    assert.equal(envLevel(), 'debug')
    process.env.MICDROP_LOG = 'off'
    assert.equal(envLevel(), 'silent')
    process.env.MICDROP_LOG = 'nonsense'
    assert.equal(envLevel(), undefined)
  })

  it('sets the level of the default logger', () => {
    process.env.MICDROP_LOG = 'trace'
    setDefaultLogger(undefined)
    assert.equal(getDefaultLogger().level, 'trace')
    delete process.env.MICDROP_LOG
    setDefaultLogger(undefined)
    assert.equal(getDefaultLogger().level, 'warn')
  })
})

describe('ComponentLogger', () => {
  afterEach(() => setDefaultLogger(undefined))

  it('logs through the default logger until attached', () => {
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    const component = new ComponentLogger('stt', () => 'FakeSTT')
    component.logger.info('Hello')
    assert.deepEqual(entries[0].fields, {
      component: 'stt',
      provider: 'FakeSTT',
    })
  })

  it('follows a default logger replaced later', () => {
    const component = new ComponentLogger('stt', () => 'FakeSTT')
    component.logger.debug('before')
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    component.logger.info('after')
    assert.equal(entries[0].message, 'after')
  })

  it('logs under the logger it is attached to', () => {
    const { logger, entries } = collect()
    const component = new ComponentLogger('tts', () => 'FakeTTS')
    component.attach(logger.child({ callId: 'abc' }))
    component.logger.info('Speaking')
    assert.deepEqual(entries[0].fields, {
      callId: 'abc',
      component: 'tts',
      provider: 'FakeTTS',
    })
  })

  it('keeps a logger set by hand over the one attached', () => {
    const manual = collect()
    const call = collect()
    const component = new ComponentLogger('agent', () => 'FakeAgent')
    component.set(manual.logger)
    component.attach(call.logger)
    component.logger.info('Answer')
    assert.equal(manual.entries.length, 1)
    assert.equal(call.entries.length, 0)
    assert.equal(component.isSet, true)
    component.set(undefined)
    component.logger.info('Answer')
    assert.equal(call.entries.length, 1)
  })
})

describe('formatLine', () => {
  it('puts the call and component first, then the fields', () => {
    const line = formatLine({
      level: 'info',
      message: 'Transcript',
      fields: {
        callId: 'abc',
        component: 'stt',
        provider: 'FakeSTT',
        text: 'Hello there',
        ms: 120,
      },
      time: new Date(2026, 0, 1, 12, 4, 31, 270).getTime(),
    })
    assert.equal(
      line,
      '12:04:31.270 INFO  abc stt/FakeSTT Transcript text="Hello there" ms=120'
    )
  })

  it('prints the stack of an error', () => {
    const error = new Error('boom')
    const line = formatLine({
      level: 'error',
      message: 'Failed',
      fields: { error },
      time: Date.now(),
    })
    assert.match(line, /Failed error="boom"\n {4}Error: boom/)
  })

  it('shortens binary data and long values', () => {
    const line = formatLine({
      level: 'trace',
      message: 'Audio',
      fields: { chunk: new Uint8Array(640), text: 'a'.repeat(400) },
      time: Date.now(),
    })
    assert.match(line, /chunk=<640 bytes>/)
    assert.match(line, /a{300}…/)
  })
})

describe('deprecate', () => {
  afterEach(() => {
    setDefaultLogger(undefined)
    resetDeprecations()
  })

  it('warns once per key, through the default logger', () => {
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    deprecate('old()', 'use new()')
    deprecate('old()', 'use new()')
    deprecate('older()', 'use newer()')
    assert.deepEqual(
      entries.map((entry) => [entry.level, entry.message]),
      [
        ['warn', 'old() is deprecated: use new()'],
        ['warn', 'older() is deprecated: use newer()'],
      ]
    )
    assert.equal(entries[0].fields.deprecation, 'old()')
  })

  it('warns when a logger is built from a name or set by hand', () => {
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    new Logger('Old')
    new ComponentLogger('stt', () => 'FakeSTT').set(collect().logger)
    assert.deepEqual(
      entries.map((entry) => entry.fields.deprecation),
      ['new Logger(name)', 'component.logger =']
    )
  })
})
