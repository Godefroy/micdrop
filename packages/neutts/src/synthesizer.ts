import { getDefaultLogger, SharedInstances } from '@micdrop/server'
import { join } from 'path'
import { Worker } from 'worker_threads'
import {
  BACKBONE,
  DECODER,
  JAPANESE_DICTIONARY,
  loadModelFiles,
  ModelSource,
} from './hub'
import type {
  NeuTTSLanguage,
  NeuTTSLocale,
  VoiceFile,
  WorkerData,
  WorkerReply,
  WorkerRequest,
} from './protocol'
import { loadRuntime, Runtime } from './runtime'

export interface SynthesizerOptions {
  model: ModelSource
  runtimeDir?: string
  /** Loads the Japanese dictionary next to the model. */
  japanese: boolean
  threads?: number
}

export interface GenerateOptions {
  voice: VoiceFile
  text: string
  language: NeuTTSLocale
  seed: number
  /** Returns false to stop the generation, the utterance being cancelled. */
  onAudio: (samples: Float32Array) => boolean
  signal?: AbortSignal
}

export interface CreateVoiceOptions {
  encoder: string
  samples: Float32Array
  sampleRate: number
  transcript: string
  language: NeuTTSLanguage
  outPath: string
}

const WORKER_PATH = join(__dirname, 'worker.mjs')

interface Job {
  onAudio?: (samples: Float32Array) => void
  resolve: (warnings: string[]) => void
  reject: (error: Error) => void
}

// Left to itself, a union loses the fields its members do not share
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never

/**
 * The model, loaded on a worker thread of its own.
 *
 * Sentences are generated one after the other, in the order they were asked
 * for, whichever call they come from: the library runs one at a time on a
 * model, and spreads it over several cores.
 */
export class Synthesizer {
  private counter = 0
  private jobs = new Map<number, Job>()
  // Set once the worker crashed or exited: every pending job was rejected
  // with it, and so is every later one
  private death?: Error

  private constructor(
    private readonly worker: Worker,
    readonly runtime: Runtime,
    // Called once when the worker dies, so the cache forgets this instance
    private readonly onDeath: () => void
  ) {
    worker.on('message', (message: WorkerReply) => this.handleReply(message))
    worker.on('error', (error) =>
      this.die(error instanceof Error ? error : new Error(String(error)))
    )
    worker.on('exit', (code) =>
      this.die(new Error(`NeuTTS worker exited with code ${code}`))
    )
    // The shared instance lives as long as the process, it must not keep it
    // up when it has nothing to say. Done once the listeners are on, since
    // adding one refs the worker again.
    worker.unref()
  }

  static async load(
    options: SynthesizerOptions,
    onDeath: () => void = () => {}
  ): Promise<Synthesizer> {
    const runtime = await loadRuntime(options.runtimeDir)
    const modelDir = await loadModelFiles(
      [BACKBONE, DECODER, ...(options.japanese ? JAPANESE_DICTIONARY : [])],
      options.model
    )
    const workerData: WorkerData = {
      library: runtime.library,
      dataDir: runtime.dataDir,
      backbone: join(modelDir, BACKBONE),
      decoder: join(modelDir, DECODER),
      threads: options.threads,
    }
    const worker = new Worker(WORKER_PATH, { workerData })

    return new Promise((resolve, reject) => {
      // The loading listeners go away once settled, the synthesizer puts its
      // own on, so a later error is not swallowed by this promise
      const settle = () => {
        worker.off('message', handleMessage)
        worker.off('error', handleError)
        worker.off('exit', handleExit)
      }
      const handleMessage = (message: WorkerReply) => {
        settle()
        if (message.type === 'ready') {
          resolve(new Synthesizer(worker, runtime, onDeath))
        } else {
          worker.terminate()
          const reason = message.type === 'loadFailed' ? message.message : ''
          reject(new Error(`NeuTTS failed to load: ${reason}`))
        }
      }
      const handleError = (error: Error) => {
        settle()
        reject(error)
      }
      const handleExit = (code: number) => {
        settle()
        reject(
          new Error(`NeuTTS worker exited with code ${code} while loading`)
        )
      }
      worker.on('message', handleMessage)
      worker.on('error', handleError)
      worker.on('exit', handleExit)
    })
  }

  /** Generates one sentence, handing its audio over as it comes. */
  async generate(options: GenerateOptions): Promise<void> {
    const { signal, onAudio, ...request } = options
    if (signal?.aborted) return

    const cancelled = new SharedArrayBuffer(4)
    const flag = new Int32Array(cancelled)
    const cancel = () => Atomics.store(flag, 0, 1)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      await this.run({ type: 'generate', ...request, cancelled }, (samples) => {
        // Audio already on its way when the cancel was asked for
        if (Atomics.load(flag, 0)) return
        if (!onAudio(samples)) cancel()
      })
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }

  /** Writes the voice of a recording, and returns what may be wrong in it. */
  createVoice(options: CreateVoiceOptions): Promise<string[]> {
    return this.run({ type: 'createVoice', ...options })
  }

  private run(
    request: WithoutId<WorkerRequest>,
    onAudio?: Job['onAudio']
  ): Promise<string[]> {
    if (this.death) return Promise.reject(this.death)
    const id = ++this.counter
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { onAudio, resolve, reject })
      this.worker.ref()
      this.worker.postMessage({ ...request, id })
    })
  }

  /**
   * Rejects every pending job and makes the cache load a new worker.
   *
   * An error event is followed by an exit event, only the first one counts.
   */
  private die(error: Error) {
    if (this.death) return
    this.death = error
    // Shared by every call, so it logs outside of any of them
    getDefaultLogger()
      .child({ component: 'tts', provider: 'NeuTTS' })
      .error('Worker died', { error })

    const jobs = [...this.jobs.values()]
    this.jobs.clear()
    for (const job of jobs) job.reject(error)
    this.worker.terminate().catch(() => {})
    this.onDeath()
  }

  private handleReply(message: WorkerReply) {
    if (!('id' in message)) return
    const job = this.jobs.get(message.id)
    if (!job) return
    if (message.type === 'audio') {
      job.onAudio?.(message.samples)
      return
    }
    this.jobs.delete(message.id)
    if (!this.jobs.size) this.worker.unref()
    if (message.type === 'failed') job.reject(new Error(message.message))
    else job.resolve(message.warnings ?? [])
  }
}

/** One worker per configuration, shared by every call, languages included. */
const synthesizers = new SharedInstances<Synthesizer>()

export function loadSynthesizer(
  options: SynthesizerOptions
): Promise<Synthesizer> {
  const key = [
    options.model.modelDir ?? null,
    options.model.cacheDir ?? null,
    options.runtimeDir ?? null,
    options.japanese,
    options.threads ?? null,
  ]
  const loading: Promise<Synthesizer> = synthesizers.load(key, () =>
    Synthesizer.load(options, () => {
      // The call after a crash loads a new worker instead of getting the dead
      // one back. A newer worker under the same key is left alone.
      if (synthesizers.get(key) === loading) synthesizers.delete(key)
    })
  )
  return loading
}
