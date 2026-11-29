/** Samples RNNoise reads and writes at once, 10 ms at 48 kHz */
export const RNNOISE_FRAME_SIZE = 480
/** The one rate RNNoise works at */
export const RNNOISE_SAMPLE_RATE = 48000

interface RnnoiseExports {
  memory: WebAssembly.Memory
  _initialize?: () => void
  malloc(size: number): number
  free(pointer: number): void
  rnnoise_create(model: number): number
  rnnoise_destroy(state: number): void
  rnnoise_process_frame(state: number, out: number, input: number): number
}

/**
 * The RNNoise library compiled to WebAssembly, one instance shared by every
 * filter of the process. Calls run one at a time on the JavaScript thread, so
 * the denoise states can live side by side in the same memory, and the
 * weights of the model are held once.
 */
export class RnnoiseModule {
  private exports: RnnoiseExports
  private heap?: Float32Array

  constructor(module: WebAssembly.Module) {
    const imports: WebAssembly.Imports = {}
    // The one import of the build tells JavaScript the memory grew, which
    // view() notices on its own
    for (const {
      module: name,
      name: field,
      kind,
    } of WebAssembly.Module.imports(module)) {
      if (kind !== 'function') continue
      imports[name] ??= {}
      imports[name][field] = () => 0
    }
    const instance = new WebAssembly.Instance(module, imports)
    this.exports = instance.exports as unknown as RnnoiseExports
    this.exports._initialize?.()
  }

  /** Creates the state of one stream, with room for one frame */
  createState(): RnnoiseState {
    const { exports } = this
    const state = exports.rnnoise_create(0)
    const frame = exports.malloc(RNNOISE_FRAME_SIZE * 4)
    if (!state || !frame) throw new Error('RNNoise is out of memory')
    return { state, frame }
  }

  /**
   * Denoises one frame in place
   * @param samples - 480 samples at 48 kHz, in the 16 bits range
   * @returns How likely the frame holds a voice, from 0 to 1
   */
  processFrame({ state, frame }: RnnoiseState, samples: Float32Array): number {
    this.view().set(samples, frame >> 2)
    const vad = this.exports.rnnoise_process_frame(state, frame, frame)
    // The memory may have grown, and moved, during the call
    samples.set(this.view().subarray(frame >> 2, (frame >> 2) + samples.length))
    return vad
  }

  destroyState({ state, frame }: RnnoiseState) {
    this.exports.rnnoise_destroy(state)
    this.exports.free(frame)
  }

  private view(): Float32Array {
    const buffer = this.exports.memory.buffer
    if (this.heap?.buffer !== buffer) this.heap = new Float32Array(buffer)
    return this.heap
  }
}

export interface RnnoiseState {
  state: number
  frame: number
}
