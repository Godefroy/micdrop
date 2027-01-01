import { ModelWorker, SharedInstances } from '@micdrop/server'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { downloadHubModel, HubOptions, parseHubModel } from './hub'
import { ModelFiles, resolveModelFiles } from './modelFiles'
import type {
  ModelInfo,
  PhononLanguage,
  PhononQuant,
  WorkerData,
  WorkerRequest,
} from './protocol'

export interface SynthesizerOptions {
  /** `hf://owner/name[@revision]` or the path to a model folder. */
  model: string
  language: PhononLanguage
  quant?: PhononQuant
  rewrites?: string
  conditions?: string[]
  hub: HubOptions
}

export interface GenerateOptions extends WorkerRequest {
  /** Returns false to stop the generation, the utterance being cancelled. */
  onAudio: (samples: Float32Array) => boolean
  signal?: AbortSignal
}

const DEFAULT_QUANT: PhononQuant = 'q8'
const WORKER_PATH = join(__dirname, 'worker.mjs')

/**
 * The model, loaded on a worker thread of its own.
 *
 * Sentences are generated one after the other, in the order they were asked
 * for, whichever call they come from: the module runs on a single thread, so
 * two generations at once would only share it.
 */
export class Synthesizer {
  private constructor(
    private readonly worker: ModelWorker<
      ModelInfo,
      WorkerRequest,
      void,
      Float32Array
    >,
    /** Model files, voices of the model folder included. */
    readonly files: ModelFiles
  ) {}

  get sampleRate(): number {
    return this.worker.info.sampleRate
  }

  /** Languages the model was trained for, as its config lists them. */
  get languages(): string[] {
    return this.worker.info.languages
  }

  static async load(
    options: SynthesizerOptions,
    onDeath?: () => void
  ): Promise<Synthesizer> {
    const quant = options.quant ?? DEFAULT_QUANT
    const modelDir = parseHubModel(options.model)
      ? await downloadHubModel(options.model, quant, options.hub)
      : options.model
    const files = resolveModelFiles(modelDir, quant)

    const workerData: WorkerData = {
      weights: files.weights,
      tokenizer: files.tokenizer,
      config: files.config,
      quant,
      language: options.language,
      rewrites: options.rewrites,
      conditions: options.conditions,
    }
    const worker = await ModelWorker.load<
      ModelInfo,
      WorkerRequest,
      void,
      Float32Array
    >(new Worker(WORKER_PATH, { workerData }), {
      name: 'Phonon',
      component: 'tts',
      onDeath,
    })
    return new Synthesizer(worker, files)
  }

  /** Generates one sentence, handing its frames over as they come. */
  generate(options: GenerateOptions): Promise<void> {
    const { signal, onAudio, ...request } = options
    return this.worker.run(request, { signal, onProgress: onAudio })
  }
}

/**
 * One worker per configuration, shared by every call.
 *
 * The language is part of it because the module normalizes text with the
 * rules it was built with.
 */
const synthesizers = new SharedInstances<Synthesizer>()

export function loadSynthesizer(
  options: SynthesizerOptions
): Promise<Synthesizer> {
  const key = [
    options.model,
    options.language,
    options.quant ?? null,
    options.rewrites ?? null,
    options.conditions ?? null,
    options.hub.cacheDir ?? null,
  ]
  // The call after a crash loads a new worker instead of getting the dead one
  return synthesizers.load(key, (forget) => Synthesizer.load(options, forget))
}
