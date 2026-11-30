import {
  LazySession,
  setSileroModelLoader,
  SILERO_SAMPLE_RATE,
  SileroModel,
} from '@micdrop/core'
import { InferenceSession, Tensor } from 'onnxruntime-react-native'
import { DEFAULT_SILERO_MODEL_URL, fetchSileroModel } from './model'

export { DEFAULT_SILERO_MODEL_URL } from './model'

export interface OnnxSileroOptions {
  /**
   * Where the Silero v5 model comes from: an address to fetch it from, a file
   * already on the device, or its bytes.
   */
  model?: string | Uint8Array
}

/**
 * Runs the Silero model on a phone, on the native ONNX runtime.
 *
 * The state machine that turns its answers into turns lives in
 * `@micdrop/core`, this only scores windows of audio. Once released, the
 * model is done with: create a new one to load it again.
 */
export class OnnxSileroModel implements SileroModel {
  private session = new LazySession('Silero', () => this.createSession())
  // Each window reads the memory the previous one left, so they are scored one
  // after the other even when the caller asks for several at once
  private runs: Promise<unknown> = Promise.resolve()
  private state: Tensor
  private sampleRate: Tensor

  constructor(private options: OnnxSileroOptions = {}) {
    this.state = newState()
    this.sampleRate = new Tensor('int64', [BigInt(SILERO_SAMPLE_RATE)])
  }

  async load() {
    await this.session.get()
  }

  private async createSession(): Promise<InferenceSession> {
    const source = this.options.model ?? DEFAULT_SILERO_MODEL_URL

    if (typeof source === 'string' && !source.startsWith('http')) {
      // A file already on the device, the runtime reads it itself
      return InferenceSession.create(source)
    }

    if (typeof source === 'string') {
      return InferenceSession.create(
        new Uint8Array(await fetchSileroModel(source))
      )
    }

    return InferenceSession.create(source)
  }

  async process(frame: Float32Array): Promise<number> {
    return this.session.use((session) => {
      const run = async () => {
        const output = await session.run({
          input: new Tensor('float32', frame, [1, frame.length]),
          state: this.state,
          sr: this.sampleRate,
        })
        this.state = output.stateN as Tensor
        return (output.output.data as Float32Array)[0]
      }
      const started = this.runs.then(run, run)
      // A failed window still lets the next one through
      this.runs = started.catch(() => undefined)
      return started
    })
  }

  reset() {
    this.state = newState()
  }

  async release() {
    await this.session.release()
  }
}

/** The memory the model carries from one window to the next, emptied */
function newState(): Tensor {
  return new Tensor('float32', new Float32Array(2 * 128), [2, 1, 128])
}

let options: OnnxSileroOptions = {}

/**
 * Says where the Silero model comes from, to ship it with the app rather than
 * fetching it on the first call.
 * @param next - Address, file or bytes of the model
 */
export function setSileroOptions(next: OnnxSileroOptions) {
  options = next
}

// The native ONNX runtime adds a good chunk to the app, so it is only linked
// in when this file is imported
setSileroModelLoader(async () => {
  const model = new OnnxSileroModel(options)
  await model.load()
  return model
})
