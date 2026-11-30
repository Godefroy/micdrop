import {
  LazySession,
  onnxWebWasmPath,
  queueOnnxRun,
  setSileroModelLoader,
  SileroModel,
  SILERO_SAMPLE_RATE,
} from '@micdrop/core'
import * as ort from 'onnxruntime-web'
import { DEFAULT_SILERO_MODEL_URL, fetchSileroModel } from './model'

export { DEFAULT_SILERO_MODEL_URL } from './model'

const DEFAULT_WASM_PATH = onnxWebWasmPath(ort.env.versions.web)

export interface OnnxSileroOptions {
  /** Address of the Silero v5 model, or the bytes of it */
  model?: string | ArrayBuffer
  /**
   * Where the ONNX runtime loads its WebAssembly files from. `false` leaves
   * them to the runtime, which finds them next to itself once a bundler has
   * emitted them, as the `@micdrop/web/vite` plugin does.
   */
  wasmPath?: string | false
}

/**
 * Runs the Silero model in the browser, on the ONNX WebAssembly runtime.
 *
 * The state machine that turns its answers into turns lives in
 * `@micdrop/core`, this only scores windows of audio. Once released, the
 * model is done with: create a new one to load it again.
 */
export class OnnxSileroModel implements SileroModel {
  private session = new LazySession('Silero', () => this.createSession())
  private state: ort.Tensor
  private sampleRate: ort.Tensor

  constructor(private options: OnnxSileroOptions = {}) {
    this.state = newState()
    this.sampleRate = new ort.Tensor('int64', [BigInt(SILERO_SAMPLE_RATE)])
  }

  async load() {
    await this.session.get()
  }

  private async createSession(): Promise<ort.InferenceSession> {
    const wasmPath = this.options.wasmPath ?? DEFAULT_WASM_PATH
    if (wasmPath !== false) {
      ort.env.wasm.wasmPaths = wasmPath
    }

    const source = this.options.model ?? DEFAULT_SILERO_MODEL_URL
    const bytes = typeof source === 'string' ? await fetchSileroModel(source) : source
    return ort.InferenceSession.create(bytes)
  }

  async process(frame: Float32Array): Promise<number> {
    return this.session.use((session) =>
      queueOnnxRun(async () => {
        const output = await session.run({
          input: new ort.Tensor('float32', frame, [1, frame.length]),
          state: this.state,
          sr: this.sampleRate,
        })
        // Carried over before the next window takes its turn, which reads it
        this.state = output.stateN as ort.Tensor
        return (output.output.data as Float32Array)[0]
      })
    )
  }

  reset() {
    this.state = newState()
  }

  async release() {
    await this.session.release()
  }
}

/** The memory the model carries from one window to the next, emptied */
function newState(): ort.Tensor {
  return new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128])
}

let options: OnnxSileroOptions = {}

/**
 * Says where the Silero model comes from, to serve it from your own domain
 * rather than from a CDN, or to hand over its bytes directly. Merged into the
 * options already set, so it keeps what the `@micdrop/web/vite` plugin chose.
 * @param next - Address or bytes of the model, and of the ONNX runtime
 */
export function setSileroOptions(next: OnnxSileroOptions) {
  options = { ...options, ...next }
}

// The ONNX runtime weighs more than the rest of Micdrop put together, so it
// only enters the bundle of an app that imports this file
setSileroModelLoader(async () => {
  const model = new OnnxSileroModel(options)
  await model.load()
  return model
})
