/**
 * The server side of the load test, run in its own process so that what it
 * measures is Micdrop alone: one MicdropServer per WebSocket, on providers
 * that answer at once.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { PassThrough, Readable } from 'node:stream'
import { WebSocketServer } from 'ws'
import { Agent, MicdropServer, STT, TTS } from '@micdrop/server'

import { ANSWER_CHUNKS, CHUNK_BYTES } from './shared'

/** Transcribes a turn the moment its audio ends */
class InstantSTT extends STT {
  transcribe(audioStream: Readable) {
    let bytes = 0
    audioStream.on('data', (chunk: Buffer) => (bytes += chunk.byteLength))
    audioStream.on('end', () => {
      if (bytes > 0) this.emit('Transcript', `${bytes} bytes of speech`)
    })
  }
}

/** Writes its answer at once, as a model would stream it */
class InstantAgent extends Agent {
  constructor() {
    super({ systemPrompt: 'You answer at once' })
  }

  protected async generateAnswer(stream: PassThrough, signal: AbortSignal) {
    const answer = 'Sure, here is an answer of about a dozen words for you.'
    for (const word of answer.split(/(?<= )/)) {
      if (signal.aborted) return
      stream.write(word)
    }
    this.addAssistantMessage(answer)
  }
}

/** Speaks any answer as one second of audio, as soon as its first word comes */
class InstantTTS extends TTS {
  private generation = 0

  speak(textStream: Readable) {
    const generation = ++this.generation
    textStream.once('data', async () => {
      for (let i = 0; i < ANSWER_CHUNKS; i++) {
        await new Promise((resolve) => setImmediate(resolve))
        if (generation !== this.generation) return
        this.emit('Audio', Buffer.alloc(CHUNK_BYTES))
      }
    })
  }

  cancel() {
    this.generation++
  }
}

// The histogram holds how late a timer of this period fires, the period
// included, which is taken off to report the lag alone
const LOOP_RESOLUTION = 10 // ms
const loopDelay = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION })
const lag = (nanoseconds: number) =>
  Math.max(0, nanoseconds / 1e6 - LOOP_RESOLUTION)
let activeCalls = 0
let endedCalls = 0
let peakHeap = 0
let peakRss = 0
let cpuStart = process.cpuUsage()
let cpuStartTime = Date.now()

const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
wss.on('connection', (socket) => {
  activeCalls++
  const server = new MicdropServer(socket, {
    stt: new InstantSTT(),
    agent: new InstantAgent(),
    tts: new InstantTTS(),
  })
  server.on('End', () => {
    activeCalls--
    endedCalls++
  })
})

const heapSampler = setInterval(() => {
  const memory = process.memoryUsage()
  peakHeap = Math.max(peakHeap, memory.heapUsed)
  peakRss = Math.max(peakRss, memory.rss)
}, 100)

function collectGarbage() {
  for (let i = 0; i < 3; i++) global.gc?.()
}

process.on('message', (message: { type: string }) => {
  switch (message.type) {
    case 'stats': {
      const memory = process.memoryUsage()
      process.send!({
        type: 'stats',
        activeCalls,
        endedCalls,
        heapUsed: memory.heapUsed,
        rss: memory.rss,
        external: memory.external,
        handles: process
          .getActiveResourcesInfo()
          .filter((type) => type !== 'PipeWrap' && type !== 'TTYWrap').length,
      })
      break
    }
    case 'gc':
      collectGarbage()
      process.send!({ type: 'gc' })
      break
    case 'startLoad':
      loopDelay.reset()
      loopDelay.enable()
      peakHeap = 0
      peakRss = 0
      cpuStart = process.cpuUsage()
      cpuStartTime = Date.now()
      process.send!({ type: 'startLoad' })
      break
    case 'stopLoad': {
      loopDelay.disable()
      const cpu = process.cpuUsage(cpuStart)
      const elapsed = (Date.now() - cpuStartTime) * 1000
      process.send!({
        type: 'stopLoad',
        loopDelay: {
          p50: lag(loopDelay.percentile(50)),
          p99: lag(loopDelay.percentile(99)),
          max: lag(loopDelay.max),
        },
        peakHeap,
        peakRss,
        cpu: (cpu.user + cpu.system) / elapsed,
      })
      break
    }
    case 'exit':
      clearInterval(heapSampler)
      wss.close(() => process.exit(0))
      break
  }
})

wss.on('listening', () => {
  const address = wss.address()
  const port = typeof address === 'object' && address ? address.port : 0
  process.send!({ type: 'ready', port })
})
