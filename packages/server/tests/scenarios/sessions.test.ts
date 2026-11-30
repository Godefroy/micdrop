import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { WebSocket, WebSocketServer } from 'ws'
import { MicdropServer, MockAgent, MockSTT } from '../../src/index'
import {
  Call,
  ScriptedAgent,
  ScriptedSTT,
  ScriptedTTS,
  sleep,
  waitFor,
} from './fakes'

// Garbage collection on demand, to tell what a call leaves behind
setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc') as () => void

const CALLS = 50

/** Timers, sockets and other handles that keep the process alive */
function activeHandles(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const type of process.getActiveResourcesInfo()) {
    counts[type] = (counts[type] ?? 0) + 1
  }
  return counts
}

/** Collects the garbage until the objects watched are gone, or gives up */
async function collect(isCollected: () => boolean, label: string) {
  for (let i = 0; i < 20 && !isCollected(); i++) {
    gc()
    await sleep(20)
  }
  assert.ok(isCollected(), label)
}

/** Watches objects that should be collected once the calls are over */
class LeakWatch {
  private collected = 0
  private watched = 0
  private registry = new FinalizationRegistry(() => this.collected++)

  watch(...objects: object[]) {
    for (const object of objects) {
      this.watched++
      this.registry.register(object, null)
    }
  }

  get remaining() {
    return this.watched - this.collected
  }
}

describe('Scenario: many calls in one process', () => {
  it(`runs ${CALLS} calls at once, each with its own conversation`, async () => {
    const calls = await Promise.all(
      Array.from({ length: CALLS }, () =>
        Call.start({
          stt: new ScriptedSTT(),
          agent: new ScriptedAgent(),
          tts: new ScriptedTTS(),
        })
      )
    )
    for (let turn = 0; turn < 3; turn++) {
      await Promise.all(
        calls.map((call, index) =>
          call.expectAnswersNextTurn(`Call ${index}, question ${turn}`)
        )
      )
    }
    calls.forEach((call, index) => {
      assert.deepEqual(call.conversation, [
        `user: Call ${index}, question 0`,
        'assistant: Answer 0',
        `user: Call ${index}, question 1`,
        'assistant: Answer 1',
        `user: Call ${index}, question 2`,
        'assistant: Answer 2',
      ])
    })
    calls.forEach((call) => call.hangUp())
  })

  it(`releases every timer and every object of ${CALLS} calls hung up mid-answer`, async () => {
    const before = activeHandles()
    const watch = new LeakWatch()

    await (async () => {
      const calls = await Promise.all(
        Array.from({ length: CALLS }, () =>
          Call.start({
            stt: new ScriptedSTT(),
            agent: new ScriptedAgent([
              [{ say: 'An answer long enough to be cut in the middle.' }],
            ]),
            tts: new ScriptedTTS(),
          })
        )
      )
      calls.forEach((call, index) => call.say(`Hello from call ${index}`))
      await Promise.all(calls.map((call) => call.waitForVoice()))
      for (const call of calls) {
        watch.watch(
          call,
          call.server,
          call.transport,
          call.stt,
          call.agent,
          call.tts
        )
        call.hangUp()
      }
      assert.ok(calls.every((call) => call.summary))
    })()

    // The timers a call starts are all cleared, or run out within a moment
    await waitFor(
      () => (activeHandles().Timeout ?? 0) <= (before.Timeout ?? 0),
      'the timers of the calls to be cleared'
    )
    await collect(
      () => watch.remaining === 0,
      `every object of the ${CALLS} calls was collected (${watch.remaining} left)`
    )
  })

  it('releases calls carried by real WebSockets once the clients leave', async () => {
    const wss = new WebSocketServer({ port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`
    const watch = new LeakWatch()
    let ended = 0
    wss.on('connection', (socket) => {
      const server = new MicdropServer(socket, {
        stt: new MockSTT(),
        agent: new MockAgent(),
        firstMessage: 'Hello',
      })
      server.on('End', () => ended++)
      watch.watch(server, socket)
    })

    await (async () => {
      const clients = await Promise.all(
        Array.from({ length: 20 }, async () => {
          const client = new WebSocket(url)
          const messages: string[] = []
          client.on('message', (data) => messages.push(data.toString()))
          await new Promise((resolve) => client.once('open', resolve))
          return { client, messages }
        })
      )
      for (const { client } of clients) {
        client.send('StartSpeaking')
        client.send(Buffer.alloc(3200))
        client.send('StopSpeaking')
      }
      await waitFor(
        () =>
          clients.every(({ messages }) =>
            messages.some((message) => message.includes('Assistant Message 0'))
          ),
        'every call to be answered'
      )
      clients.forEach(({ client }) => client.close())
    })()

    await waitFor(() => ended === 20, 'every call to end')
    await new Promise((resolve) => wss.close(resolve))
    await collect(
      () => watch.remaining === 0,
      `every server and socket was collected (${watch.remaining} left)`
    )
  })
})
