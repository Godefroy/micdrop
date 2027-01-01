import type { ModelWorkerJob, ModelWorkerReply } from '@micdrop/server'
import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { initSync, Model } from 'phonon-tts/raw'
import { parentPort, workerData } from 'worker_threads'
import type { ModelInfo, WorkerData, WorkerRequest } from './protocol'

/**
 * Runs the Phonon WebAssembly module off the main thread.
 *
 * The module generates one 80 ms frame per step and computes it without
 * yielding, so running it on the event loop of the server would hold every
 * other call for the length of a sentence. Here the frames are produced one
 * at a time, and a cancel is looked for between two of them.
 */

const port = parentPort!
const data = workerData as WorkerData
const require = createRequire(import.meta.url)

// Voices are registered once, the model keeps their state by index
const voiceIndexes = new Map<string, number>()

function reply(
  message: ModelWorkerReply<ModelInfo, void, Float32Array>,
  transfer?: ArrayBuffer[]
) {
  port.postMessage(message, transfer ?? [])
}

/**
 * The package ships the module built with Relaxed SIMD, and a build without
 * it for engines that cannot compile that one.
 */
function initModule() {
  try {
    initSync({
      module: readFileSync(
        require.resolve('phonon-tts/wasm/phonon_tts_bg.wasm')
      ),
    })
  } catch {
    initSync({
      module: readFileSync(
        require.resolve('phonon-tts/wasm/phonon_tts_simd_bg.wasm')
      ),
    })
  }
}

async function load(): Promise<Model> {
  initModule()
  const model = await Model.load(
    readFileSync(data.weights),
    readFileSync(data.tokenizer),
    readFileSync(data.config),
    data.quant,
    data.language,
    data.rewrites,
    data.conditions,
    'cpu'
  )
  reply({
    type: 'ready',
    info: { sampleRate: model.sample_rate(), languages: model.languages() },
  })
  return model
}

function getVoiceIndex(model: Model, path: string): number {
  let index = voiceIndexes.get(path)
  if (index === undefined) {
    index = model.add_voice(readFileSync(path))
    voiceIndexes.set(path, index)
  }
  return index
}

async function generate(
  model: Model,
  { id, request, cancelled }: ModelWorkerJob<WorkerRequest>
) {
  const isCancelled = () => Atomics.load(cancelled, 0) === 1
  // Cancelled while it was waiting for its turn
  if (isCancelled()) return
  model.start_generation(
    // Without a voice, a model whose voice is a condition speaks its own
    request.voicePath === undefined
      ? undefined
      : getVoiceIndex(model, request.voicePath),
    request.text,
    request.temperature,
    BigInt(request.seed)
  )
  try {
    // Long sentences are split into chunks, each one prompted in turn
    while (!isCancelled() && model.next_chunk() !== undefined) {
      while (!isCancelled()) {
        const samples: Float32Array | undefined = await model.generation_step()
        if (!samples) break
        reply({ type: 'progress', id, progress: samples }, [
          samples.buffer as ArrayBuffer,
        ])
      }
    }
  } finally {
    model.stop_generation()
  }
}

load()
  .then((model) => {
    // The module generates one sentence at a time, each waits for the last
    let previous = Promise.resolve()
    port.on('message', (job: ModelWorkerJob<WorkerRequest>) => {
      previous = previous
        .then(() => generate(model, job))
        .then(() => reply({ type: 'done', id: job.id, result: undefined }))
        .catch((error) =>
          reply({ type: 'failed', id: job.id, message: String(error) })
        )
    })
  })
  .catch((error) => reply({ type: 'loadFailed', message: String(error) }))
