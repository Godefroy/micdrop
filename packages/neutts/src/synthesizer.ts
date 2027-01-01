import { ModelWorker, SharedInstances } from '@micdrop/server'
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
  CreateVoiceRequest,
  GenerateRequest,
  WorkerData,
  WorkerRequest,
  WorkerResult,
} from './protocol'
import { loadRuntime, Runtime } from './runtime'

export interface SynthesizerOptions {
  model: ModelSource
  runtimeDir?: string
  /** Loads the Japanese dictionary next to the model. */
  japanese: boolean
  threads?: number
}

export interface GenerateOptions extends Omit<GenerateRequest, 'type'> {
  /** Returns false to stop the generation, the utterance being cancelled. */
  onAudio: (samples: Float32Array) => boolean
  signal?: AbortSignal
}

const WORKER_PATH = join(__dirname, 'worker.mjs')

/**
 * The model, loaded on a worker thread of its own.
 *
 * Sentences are generated one after the other, in the order they were asked
 * for, whichever call they come from: the library runs one at a time on a
 * model, and spreads it over several cores.
 */
export class Synthesizer {
  private constructor(
    private readonly worker: ModelWorker<
      undefined,
      WorkerRequest,
      WorkerResult,
      Float32Array
    >,
    readonly runtime: Runtime
  ) {}

  static async load(
    options: SynthesizerOptions,
    onDeath?: () => void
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
    const worker = await ModelWorker.load<
      undefined,
      WorkerRequest,
      WorkerResult,
      Float32Array
    >(new Worker(WORKER_PATH, { workerData }), {
      name: 'NeuTTS',
      component: 'tts',
      onDeath,
    })
    return new Synthesizer(worker, runtime)
  }

  /** Generates one sentence, handing its audio over as it comes. */
  async generate(options: GenerateOptions): Promise<void> {
    const { signal, onAudio, ...request } = options
    await this.worker.run(
      { type: 'generate', ...request },
      { signal, onProgress: onAudio }
    )
  }

  /** Writes the voice of a recording, and returns what may be wrong in it. */
  createVoice(options: Omit<CreateVoiceRequest, 'type'>): Promise<string[]> {
    return this.worker.run({ type: 'createVoice', ...options })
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
  // The call after a crash loads a new worker instead of getting the dead one
  return synthesizers.load(key, (forget) => Synthesizer.load(options, forget))
}
