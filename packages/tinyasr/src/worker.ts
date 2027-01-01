import type { ModelWorkerJob, ModelWorkerReply } from '@micdrop/server'
import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { parentPort, workerData } from 'worker_threads'
import { gunzipSync } from 'zlib'
import type { ModelInfo, WorkerData, WorkerRequest } from './protocol'

/**
 * Runs the tinyasr WebAssembly module off the main thread.
 *
 * The module transcribes an utterance without yielding, a few hundred
 * milliseconds for a long sentence, so running it on the event loop of the
 * server would hold the audio of every other call meanwhile. Utterances are
 * transcribed one after the other, in the order they were asked for.
 */

// Node has WebAssembly, its types only come with the DOM ones
declare const WebAssembly: {
  Module: new (bytes: Uint8Array) => object
  Instance: new (module: object, imports: object) => { exports: unknown }
}

/** The C API of tinyasr (include/tinyasr.h), as the module exports it. */
interface TinyAsrExports {
  memory: { buffer: ArrayBuffer }
  tinyasr_alloc(size: number): number
  tinyasr_dealloc(pointer: number, size: number): void
  tinyasr_load(
    model: number,
    modelLength: number,
    vad: number,
    vadLength: number,
    error: number,
    errorLength: number
  ): number
  tinyasr_lang_count(models: number): number
  tinyasr_lang(models: number, index: number): number
  tinyasr_file_new(
    models: number,
    language: number,
    beam: number,
    error: number,
    errorLength: number
  ): number
  tinyasr_file_set_context(
    file: number,
    title: number,
    description: number,
    caption: number,
    score: number
  ): void
  tinyasr_file_push(file: number, samples: number, count: number): void
  tinyasr_file_finish(file: number): void
  tinyasr_file_next(file: number): number
  tinyasr_file_free(file: number): void
}

interface Word {
  text: string
  /** Set when the word follows the previous one without a space. */
  join?: boolean
}

const ERROR_LENGTH = 512

const port = parentPort!
const data = workerData as WorkerData
const wasmDir = join(dirname(fileURLToPath(import.meta.url)), 'wasm')

let tinyasr: TinyAsrExports
let models = 0

function reply(message: ModelWorkerReply<ModelInfo, string>) {
  port.postMessage(message)
}

/**
 * The package ships the module built with Relaxed SIMD, and a build without
 * it for engines that cannot compile that one.
 */
function instantiate(): TinyAsrExports {
  const imports = { env: { now: () => performance.now() / 1000 } }
  const instantiateBuild = (file: string) =>
    new WebAssembly.Instance(
      new WebAssembly.Module(readFileSync(join(wasmDir, file))),
      imports
    ).exports as TinyAsrExports
  try {
    return instantiateBuild('tinyasr-relaxed.wasm')
  } catch {
    return instantiateBuild('tinyasr.wasm')
  }
}

// The memory of the module moves when it grows, so views on it are taken
// again after every call that may allocate

/** Copies bytes into the module and returns where they are. */
function copyIn(bytes: Uint8Array): number {
  const pointer = tinyasr.tinyasr_alloc(bytes.length)
  new Uint8Array(tinyasr.memory.buffer).set(bytes, pointer)
  return pointer
}

/** Runs `use` with a string of the module, freed afterwards. */
function withString<T>(text: string, use: (pointer: number) => T): T {
  const bytes = new TextEncoder().encode(`${text}\0`)
  const pointer = copyIn(bytes)
  try {
    return use(pointer)
  } finally {
    tinyasr.tinyasr_dealloc(pointer, bytes.length)
  }
}

/** Reads a NUL-terminated string of the module. */
function readString(pointer: number): string {
  const memory = new Uint8Array(tinyasr.memory.buffer)
  let end = pointer
  while (memory[end]) end++
  return new TextDecoder().decode(memory.subarray(pointer, end))
}

/** Runs `call` with a buffer the library writes its error message into. */
function withError(call: (error: number) => number, failure: string): number {
  const error = tinyasr.tinyasr_alloc(ERROR_LENGTH)
  new Uint8Array(tinyasr.memory.buffer).fill(0, error, error + ERROR_LENGTH)
  try {
    const result = call(error)
    if (!result) throw new Error(`${failure}: ${readString(error)}`)
    return result
  } finally {
    tinyasr.tinyasr_dealloc(error, ERROR_LENGTH)
  }
}

function load() {
  tinyasr = instantiate()

  // The library copies both files, so they are freed once it has them
  const model = gunzipSync(readFileSync(data.model))
  const vad = gunzipSync(readFileSync(data.vad))
  const modelPointer = copyIn(model)
  const vadPointer = copyIn(vad)
  try {
    models = withError(
      (error) =>
        tinyasr.tinyasr_load(
          modelPointer,
          model.length,
          vadPointer,
          vad.length,
          error,
          ERROR_LENGTH
        ),
      'tinyasr could not read the model'
    )
  } finally {
    tinyasr.tinyasr_dealloc(modelPointer, model.length)
    tinyasr.tinyasr_dealloc(vadPointer, vad.length)
  }

  const count = tinyasr.tinyasr_lang_count(models)
  const languages = Array.from({ length: count }, (_, index) =>
    readString(tinyasr.tinyasr_lang(models, index))
  )
  reply({ type: 'ready', info: { languages } })
}

function transcribe(request: WorkerRequest): string {
  const { samples } = request
  if (samples.length === 0) return ''

  const file = withString(request.language, (language) =>
    withError(
      (error) =>
        tinyasr.tinyasr_file_new(
          models,
          language,
          request.beam,
          error,
          ERROR_LENGTH
        ),
      'tinyasr refused the utterance'
    )
  )

  try {
    if (request.keyterms) {
      // A null description and caption, and the default score
      withString(request.keyterms, (keyterms) =>
        tinyasr.tinyasr_file_set_context(file, keyterms, 0, 0, 0)
      )
    }

    const bytes = samples.length * Float32Array.BYTES_PER_ELEMENT
    const audio = tinyasr.tinyasr_alloc(bytes)
    try {
      new Float32Array(tinyasr.memory.buffer, audio, samples.length).set(
        samples
      )
      tinyasr.tinyasr_file_push(file, audio, samples.length)
    } finally {
      tinyasr.tinyasr_dealloc(audio, bytes)
    }
    tinyasr.tinyasr_file_finish(file)

    // The text comes in pieces, each one a JSON array of words
    const words: Word[] = []
    for (;;) {
      const piece = tinyasr.tinyasr_file_next(file)
      if (!piece) break
      words.push(...(JSON.parse(readString(piece)) as Word[]))
    }
    return words
      .map((word, index) => (index && !word.join ? ' ' : '') + word.text)
      .join('')
      .trim()
  } finally {
    tinyasr.tinyasr_file_free(file)
  }
}

port.on('message', ({ id, request }: ModelWorkerJob<WorkerRequest>) => {
  try {
    reply({ type: 'done', id, result: transcribe(request) })
  } catch (error) {
    reply({ type: 'failed', id, message: String(error) })
  }
})

try {
  load()
} catch (error) {
  reply({ type: 'loadFailed', message: String(error) })
}
