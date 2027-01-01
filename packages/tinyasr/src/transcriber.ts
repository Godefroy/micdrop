import { ModelWorker, SharedInstances } from '@micdrop/server'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { downloadModel } from './hub'
import type { TinyAsrModelName } from './models'
import type { ModelInfo, WorkerData, WorkerRequest } from './protocol'

export interface TranscriberOptions {
  model: TinyAsrModelName
  /** Hugging Face cache folder. */
  cacheDir?: string
}

const WORKER_PATH = join(__dirname, 'worker.mjs')

/**
 * The model, loaded on a worker thread of its own.
 *
 * Utterances are transcribed one after the other, in the order they were
 * asked for, whichever call they come from: the module runs on a single
 * thread, so two transcriptions at once would only share it.
 */
export class Transcriber {
  private constructor(
    private readonly worker: ModelWorker<ModelInfo, WorkerRequest, string>
  ) {}

  /** Languages of the model, as its file names them. */
  get languages(): string[] {
    return this.worker.info.languages
  }

  static async load(
    options: TranscriberOptions,
    onDeath?: () => void
  ): Promise<Transcriber> {
    const files = await downloadModel(options.model, options.cacheDir)
    const workerData: WorkerData = files
    const worker = await ModelWorker.load<ModelInfo, WorkerRequest, string>(
      new Worker(WORKER_PATH, { workerData }),
      { name: 'TinyASR', component: 'stt', onDeath }
    )
    return new Transcriber(worker)
  }

  /** Transcribes one utterance, an empty string when it holds no speech. */
  transcribe(request: WorkerRequest): Promise<string> {
    return this.worker.run(request, {
      transfer: [request.samples.buffer as ArrayBuffer],
    })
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
  // The call after a crash loads a new worker instead of getting the dead one
  return transcribers.load(key, (forget) => Transcriber.load(options, forget))
}
