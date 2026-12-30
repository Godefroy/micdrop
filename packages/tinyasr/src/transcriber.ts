import { getDefaultLogger, SharedInstances } from '@micdrop/server'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { downloadModel } from './hub'
import type { TinyAsrModelName } from './models'
import type { WorkerData, WorkerReply, WorkerRequest } from './protocol'

export interface TranscriberOptions {
  model: TinyAsrModelName
  /** Hugging Face cache folder. */
  cacheDir?: string
}

export interface TranscribeOptions {
  /** Mono audio at 16 kHz, between -1 and 1. Handed over to the worker. */
  samples: Float32Array
  /** A code among `languages`. */
  language: string
  beam: number
  keyterms?: string
}

const WORKER_PATH = join(__dirname, 'worker.mjs')

interface Transcription {
  resolve: (text: string) => void
  reject: (error: Error) => void
}

/**
 * Ready while its worker runs. Dead once the worker crashed or exited: every
 * pending utterance was rejected with that error, and so is every later one.
 */
type TranscriberState = { status: 'ready' } | { status: 'dead'; error: Error }

/**
 * The model, loaded on a worker thread of its own.
 *
 * Utterances are transcribed one after the other, in the order they were
 * asked for, whichever call they come from: the module runs on a single
 * thread, so two transcriptions at once would only share it.
 */
export class Transcriber {
  private counter = 0
  private transcriptions = new Map<number, Transcription>()
  private state: TranscriberState = { status: 'ready' }

  private constructor(
    private readonly worker: Worker,
    /** Languages of the model, as its file names them. */
    readonly languages: string[],
    // Called once when the worker dies, so the cache forgets this instance
    private readonly onDeath: () => void
  ) {
    worker.on('message', (message: WorkerReply) => this.handleReply(message))
    // A worker that crashes (out of memory, a panic in the module) or exits
    // would otherwise leave every pending utterance waiting forever
    worker.on('error', (error) =>
      this.die(error instanceof Error ? error : new Error(String(error)))
    )
    worker.on('exit', (code) =>
      this.die(new Error(`TinyASR worker exited with code ${code}`))
    )
    // The shared instance lives as long as the process, so it only keeps it
    // up while an utterance is being transcribed. Done once the listeners are
    // on, since adding one refs the worker again.
    worker.unref()
  }

  static async load(
    options: TranscriberOptions,
    onDeath: () => void = () => {}
  ): Promise<Transcriber> {
    const files = await downloadModel(options.model, options.cacheDir)
    const workerData: WorkerData = files
    const worker = new Worker(WORKER_PATH, { workerData })

    return new Promise((resolve, reject) => {
      // The loading listeners go away once settled, the transcriber puts its
      // own on, so a later error is not swallowed by this promise
      const settle = () => {
        worker.off('message', handleReady)
        worker.off('error', handleError)
        worker.off('exit', handleExit)
      }
      const handleReady = (message: WorkerReply) => {
        if (message.type === 'ready') {
          settle()
          resolve(new Transcriber(worker, message.languages, onDeath))
        } else if (message.type === 'loadFailed') {
          settle()
          worker.terminate()
          reject(new Error(`TinyASR failed to load: ${message.message}`))
        }
      }
      const handleError = (error: Error) => {
        settle()
        reject(error)
      }
      const handleExit = (code: number) => {
        settle()
        reject(
          new Error(`TinyASR worker exited with code ${code} while loading`)
        )
      }
      worker.on('message', handleReady)
      worker.on('error', handleError)
      worker.on('exit', handleExit)
    })
  }

  /** Transcribes one utterance, an empty string when it holds no speech. */
  transcribe(options: TranscribeOptions): Promise<string> {
    if (this.state.status === 'dead') return Promise.reject(this.state.error)
    const id = ++this.counter

    return new Promise<string>((resolve, reject) => {
      this.transcriptions.set(id, { resolve, reject })
      // A script waiting for a transcript must not exit before it comes
      this.worker.ref()
      const request: WorkerRequest = { type: 'transcribe', id, ...options }
      this.worker.postMessage(request, [options.samples.buffer as ArrayBuffer])
    })
  }

  /**
   * Rejects every pending utterance and makes the cache load a new worker.
   *
   * An error event is followed by an exit event, only the first one counts.
   */
  private die(error: Error) {
    if (this.state.status === 'dead') return
    this.state = { status: 'dead', error }
    // Shared by every call, so it logs outside of any of them
    getDefaultLogger()
      .child({ component: 'stt', provider: 'TinyAsrSTT' })
      .error('Worker died', { error })

    const transcriptions = [...this.transcriptions.values()]
    this.transcriptions.clear()
    for (const transcription of transcriptions) transcription.reject(error)
    this.worker.terminate().catch(() => {})
    this.onDeath()
  }

  private handleReply(message: WorkerReply) {
    if (!('id' in message)) return
    const transcription = this.transcriptions.get(message.id)
    if (!transcription) return
    this.transcriptions.delete(message.id)
    if (this.transcriptions.size === 0) this.worker.unref()

    if (message.type === 'transcript') transcription.resolve(message.text)
    else transcription.reject(new Error(message.message))
  }
}

/**
 * One worker per model, shared by every call and by the languages of the
 * model: each one holds a few hundred megabytes once loaded.
 */
const transcribers = new SharedInstances<Transcriber>()

export function loadTranscriber(
  options: TranscriberOptions
): Promise<Transcriber> {
  const key = [options.model, options.cacheDir ?? null]
  const loading: Promise<Transcriber> = transcribers.load(key, () =>
    Transcriber.load(options, () => {
      // The call after a crash loads a new worker instead of getting the dead
      // one back. A newer worker under the same key is left alone.
      if (transcribers.get(key) === loading) transcribers.delete(key)
    })
  )
  return loading
}
