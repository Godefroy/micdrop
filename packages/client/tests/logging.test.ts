import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { after, afterEach, describe, it } from 'node:test'
import { WebSocketServer } from 'ws'
import { MicdropServer, MockAgent, STT } from '@micdrop/server'
import { type LogEntry, Logger, setDefaultLogger } from '@micdrop/core'
import { Mic, Speaker } from '../src/audio'
import { MicdropClient } from '../src/client'
import { FakeMicDriver, FakeSpeakerDriver } from './fakes'

class SilentSTT extends STT {
  transcribe(audioStream: Readable) {
    audioStream.on('data', () => {})
  }
}

function collect(level: Logger['level'] = 'trace') {
  const entries: LogEntry[] = []
  const logger = new Logger({ level, output: (entry) => entries.push(entry) })
  return { logger, entries }
}

async function waitFor(check: () => boolean, message: string) {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('Logging of the client', () => {
  afterEach(() => setDefaultLogger(undefined))

  it('logs through the logger of its options', () => {
    const { logger, entries } = collect()
    const client = new MicdropClient({ logger })
    client.logger.info('Hello')
    assert.equal(entries[0].fields.component, 'client')
  })

  it('logs from debug up with debugLog', () => {
    const client = new MicdropClient({ debugLog: true })
    assert.equal(client.logger.level, 'debug')
    assert.equal(client.logger.isEnabled('trace'), false)
  })

  it('follows the default logger without options', () => {
    const client = new MicdropClient()
    assert.equal(client.logger.level, getLevel())
    const { logger, entries } = collect()
    setDefaultLogger(logger)
    client.logger.warn('Careful')
    assert.equal(entries.length, 1)
  })

  describe('during a call', () => {
    let wss: WebSocketServer
    let client: MicdropClient

    after(async () => {
      await client?.stop()
      wss?.close()
    })

    it('hands its logger to the transport, the recorder, the mic and the speaker', async () => {
      wss = new WebSocketServer({ port: 0 })
      await new Promise((resolve) => wss.once('listening', resolve))
      const url = `ws://localhost:${(wss.address() as AddressInfo).port}`
      wss.on('connection', (socket) => {
        new MicdropServer(socket, {
          stt: new SilentSTT(),
          agent: new MockAgent(),
          logger: false,
        })
      })
      Mic.setDriver(new FakeMicDriver())
      Speaker.setDriver(new FakeSpeakerDriver())

      const { logger, entries } = collect()
      client = new MicdropClient({ logger })
      await client.start({ url })
      await waitFor(() => client.isStarted, 'the call to start')

      const components = new Set(entries.map((entry) => entry.fields.component))
      assert.ok(components.has('client'))
      const transport = (client as any).transport
      transport.logger.debug('From the transport')
      assert.ok(entries.some((entry) => entry.fields.component === 'transport'))
      assert.equal(client.micRecorder?.logger.fields.component, 'recorder')
      assert.equal(Mic.logger.fields.component, 'mic')
      Mic.logger.debug('From the mic')
      Speaker.logger.debug('From the speaker')
      assert.ok(entries.some((entry) => entry.message === 'From the mic'))
      assert.ok(entries.some((entry) => entry.message === 'From the speaker'))
      assert.ok(entries.some((entry) => entry.message === 'Connected'))
    })
  })
})

function getLevel() {
  const value = process.env.MICDROP_LOG
  return value ? value.toLowerCase() : 'warn'
}
