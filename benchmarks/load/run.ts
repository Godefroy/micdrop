/**
 * Load test of Micdrop itself.
 *
 * Starts the server in its own process, opens many calls to it over real
 * WebSockets, and has each one speak turns of one second of audio at real
 * time pace. The providers answer at once, so what is measured is what
 * Micdrop adds: memory per call, event loop lag of the server, latency from
 * the end of a turn to the first byte of the answer, and what is left once
 * every call has hung up.
 *
 * Usage: pnpm bench:load [--calls 200] [--turns 5]
 */
import { fork } from 'node:child_process'
import { cpus, totalmem } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { ANSWER_CHUNKS, CHUNK_BYTES } from './shared'

const args = process.argv.slice(2)
function option(name: string, fallback: number): number {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? fallback : Number(args[index + 1])
}
const CALLS = option('calls', 200)
const TURNS = option('turns', 5)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// The server process, and a way to ask it something
const child = fork(join(__dirname, 'server.ts'), [], {
  execArgv: ['--expose-gc', '--import', 'tsx'],
})
function ask<T = any>(type: string): Promise<T> {
  return new Promise((resolve) => {
    const onMessage = (message: any) => {
      if (message.type !== type) return
      child.off('message', onMessage)
      resolve(message)
    }
    child.on('message', onMessage)
    child.send({ type })
  })
}

interface Client {
  socket: WebSocket
  latencies: number[]
}

/** Opens a call, which is ready once the server hands it the first turn */
async function openCall(url: string): Promise<Client> {
  const socket = new WebSocket(url)
  await new Promise<void>((resolve, reject) => {
    socket.once('message', () => resolve())
    socket.once('error', reject)
  })
  return { socket, latencies: [] }
}

/** One turn: a second of speech at real time pace, then the whole answer */
async function speakTurn(client: Client) {
  const { socket } = client
  socket.send('StartSpeaking')
  for (let i = 0; i < 10; i++) {
    socket.send(Buffer.alloc(CHUNK_BYTES))
    await sleep(100)
  }
  const start = performance.now()
  let first = 0
  let chunks = 0
  await new Promise<void>((resolve) => {
    const onMessage = (data: Buffer, isBinary: boolean) => {
      if (!isBinary) return
      if (chunks === 0) first = performance.now()
      chunks++
      if (chunks < ANSWER_CHUNKS) return
      socket.off('message', onMessage)
      resolve()
    }
    socket.on('message', onMessage)
    socket.send('StopSpeaking')
  })
  client.latencies.push(first - start)
}

async function runCall(client: Client) {
  // Calls do not speak in step
  await sleep(Math.random() * 1000)
  for (let turn = 0; turn < TURNS; turn++) {
    await speakTurn(client)
    await sleep(200 + Math.random() * 500)
  }
}

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[
    Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  ]
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1)
const kb = (bytes: number) => (bytes / 1024).toFixed(0)
const ms = (value: number) => value.toFixed(2)

/** Waits for the server to have ended every call, five seconds at most */
async function waitForCallsToEnd() {
  for (let i = 0; i < 100; i++) {
    const { activeCalls } = await ask('stats')
    if (activeCalls === 0) return
    await sleep(50)
  }
}

async function main() {
  const { port } = await ask<{ port: number }>('ready')
  const url = `ws://127.0.0.1:${port}`

  // A few calls first, so that the code they run is compiled before the
  // baseline and does not count as memory left over by the calls
  const warmUp = await Promise.all(
    Array.from({ length: 10 }, () => openCall(url))
  )
  await Promise.all(warmUp.map(speakTurn))
  warmUp.forEach(({ socket }) => socket.close())
  await waitForCallsToEnd()

  await ask('gc')
  const baseline = await ask('stats')

  // Open the calls, a few at a time as a real service would see them come
  const clients: Client[] = []
  for (let i = 0; i < CALLS; i += 50) {
    const batch = Math.min(50, CALLS - i)
    clients.push(
      ...(await Promise.all(Array.from({ length: batch }, () => openCall(url))))
    )
  }
  await ask('gc')
  const idle = await ask('stats')

  await ask('startLoad')
  const loadStart = Date.now()
  await Promise.all(clients.map(runCall))
  const loadDuration = Date.now() - loadStart
  const load = await ask('stopLoad')

  // Everybody hangs up
  clients.forEach(({ socket }) => socket.close())
  await waitForCallsToEnd()
  await sleep(200)
  await ask('gc')
  const after = await ask('stats')

  const latencies = clients.flatMap((client) => client.latencies)
  const report = {
    machine: `${cpus()[0].model}, ${cpus().length} cores, ${mb(totalmem())} MB, Node ${process.version}`,
    calls: CALLS,
    turns: latencies.length,
    loadDuration: `${(loadDuration / 1000).toFixed(1)} s`,
    memory: {
      heapPerIdleCall: `${kb((idle.heapUsed - baseline.heapUsed) / CALLS)} KB`,
      rssPerIdleCall: `${kb((idle.rss - baseline.rss) / CALLS)} KB`,
      peakHeapUnderLoad: `${mb(load.peakHeap)} MB`,
      peakRssUnderLoad: `${mb(load.peakRss)} MB`,
      baselineHeap: `${mb(baseline.heapUsed)} MB`,
    },
    serverCpu: `${(load.cpu * 100).toFixed(0)} % of one core`,
    eventLoopLag: {
      p50: `${ms(load.loopDelay.p50)} ms`,
      p99: `${ms(load.loopDelay.p99)} ms`,
      max: `${ms(load.loopDelay.max)} ms`,
    },
    endOfTurnToFirstAudio: {
      p50: `${ms(percentile(latencies, 50))} ms`,
      p95: `${ms(percentile(latencies, 95))} ms`,
      p99: `${ms(percentile(latencies, 99))} ms`,
      max: `${ms(Math.max(...latencies))} ms`,
    },
    afterHangUp: {
      callsStillOpen: after.activeCalls,
      callsEnded: after.endedCalls - warmUp.length,
      heapLeftOver: `${kb(after.heapUsed - baseline.heapUsed)} KB`,
      handles: `${after.handles} (${baseline.handles} at start)`,
    },
  }
  console.log(JSON.stringify(report, null, 2))
  await ask('exit').catch(() => {})
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    child.kill()
  })
