import { getLoadedRnnoise, loadRnnoise, RnnoiseWasmSource } from './load'
import { FloatResampler } from '@micdrop/core'
import {
  RNNOISE_FRAME_SIZE,
  RNNOISE_SAMPLE_RATE,
  RnnoiseModule,
  RnnoiseState,
} from './wasm'

// RNNoise reads samples in the 16 bits range
const SCALE = 32768
// How far behind its input RNNoise writes its output, at 48 kHz
const RNNOISE_DELAY = 960

export interface RnnoiseFilterOptions {
  /**
   * How much of the denoised audio to keep, from 0 (the audio as received) to
   * 1 (fully denoised, the default). Lower values leave some of the room in,
   * for a transcriber that hears better with it.
   */
  strength?: number

  /** The WebAssembly of RNNoise, for a runtime that cannot read it from the package */
  wasm?: RnnoiseWasmSource
}

/**
 * Removes the background noise from a voice with RNNoise, the recurrent
 * network of Xiph.Org, compiled to WebAssembly.
 *
 * It implements the `AudioFilter` interface of Micdrop: hand one to the
 * `audioFilters` of a call. Any sample rate works, the audio is brought to the
 * 48 kHz RNNoise runs at and back. It delays the audio by about 20 ms and
 * costs a few milliseconds of CPU per second of audio.
 *
 * A filter holds the state of one stream: give each call its own, and destroy
 * it when the call ends, which `MicdropServer` does.
 */
export class RnnoiseFilter {
  /** How likely the last frame held a voice, from 0 to 1, as RNNoise sees it */
  public voiceProbability = 0

  private module?: RnnoiseModule
  private loading?: Promise<RnnoiseModule>
  private state?: RnnoiseState
  private readonly strength: number
  private isDestroyed = false

  private sampleRate = 0
  private upsampler?: FloatResampler
  private downsampler?: FloatResampler
  // Samples at 48 kHz waiting for a full frame, in the 16 bits range
  private pending = new Float32Array(RNNOISE_FRAME_SIZE * 4)
  private pendingLength = 0
  private frame = new Float32Array(RNNOISE_FRAME_SIZE)
  // The input, as far behind as the output of RNNoise, for a partial strength
  private dry = new Float32Array(RNNOISE_DELAY + RNNOISE_FRAME_SIZE)

  constructor(options: RnnoiseFilterOptions = {}) {
    const strength = options.strength ?? 1
    if (!(strength >= 0 && strength <= 1)) {
      throw new Error(
        `RnnoiseFilter strength must be between 0 and 1, got ${strength}`
      )
    }
    this.strength = strength
    // Once RNNoise is compiled, every filter starts ready
    this.module = getLoadedRnnoise()
    if (this.module) return
    this.loading = loadRnnoise(options.wasm)
    this.loading.then(
      (module) => {
        this.module = module
        this.loading = undefined
      },
      // Reported by the first call to process()
      () => {}
    )
  }

  /**
   * Denoises the audio received since the last call
   * @param frames - Mono samples, in the -1..1 range
   * @param sampleRate - Sample rate of `frames`, in Hz
   * @returns The denoised samples, about 20 ms behind
   */
  process(
    frames: Float32Array,
    sampleRate: number
  ): Float32Array | Promise<Float32Array> {
    if (this.isDestroyed) throw new Error('RnnoiseFilter was destroyed')
    if (!this.module) {
      // Only the chunks received while RNNoise compiles wait for it
      return this.loading!.then(() => this.process(frames, sampleRate))
    }
    if (sampleRate !== this.sampleRate) this.setSampleRate(sampleRate)
    this.state ??= this.module.createState()

    const input = this.upsampler ? this.upsampler.process(frames) : frames
    this.append(input)

    const frameCount = Math.floor(this.pendingLength / RNNOISE_FRAME_SIZE)
    const output = new Float32Array(frameCount * RNNOISE_FRAME_SIZE)
    const frame = this.frame
    for (let f = 0; f < frameCount; f++) {
      const offset = f * RNNOISE_FRAME_SIZE
      const input = this.pending.subarray(offset, offset + RNNOISE_FRAME_SIZE)
      frame.set(input)
      this.voiceProbability = this.module.processFrame(this.state, frame)
      if (this.strength < 1) this.mixDry(input, frame)
      output.set(frame, offset)
    }
    this.consume(frameCount * RNNOISE_FRAME_SIZE)

    for (let i = 0; i < output.length; i++) output[i] /= SCALE
    return this.downsampler ? this.downsampler.process(output) : output
  }

  /** Forgets the audio held back, and what RNNoise learnt of the noise */
  reset() {
    this.pendingLength = 0
    this.dry.fill(0)
    this.upsampler?.reset()
    this.downsampler?.reset()
    this.voiceProbability = 0
    if (this.state && this.module) {
      this.module.destroyState(this.state)
      this.state = undefined
    }
  }

  /** Frees the memory of the stream */
  destroy() {
    if (this.isDestroyed) return
    this.reset()
    this.isDestroyed = true
  }

  private setSampleRate(sampleRate: number) {
    if (!(sampleRate > 0)) {
      throw new Error(`RnnoiseFilter got an invalid sample rate: ${sampleRate}`)
    }
    this.reset()
    this.sampleRate = sampleRate
    const same = sampleRate === RNNOISE_SAMPLE_RATE
    this.upsampler = same
      ? undefined
      : new FloatResampler(sampleRate, RNNOISE_SAMPLE_RATE)
    this.downsampler = same
      ? undefined
      : new FloatResampler(RNNOISE_SAMPLE_RATE, sampleRate)
  }

  /** Adds samples at 48 kHz, scaled to the 16 bits range */
  private append(samples: Float32Array) {
    const needed = this.pendingLength + samples.length
    if (needed > this.pending.length) {
      const grown = new Float32Array(Math.max(needed, this.pending.length * 2))
      grown.set(this.pending.subarray(0, this.pendingLength))
      this.pending = grown
    }
    const { pending } = this
    let j = this.pendingLength
    for (let i = 0; i < samples.length; i++) pending[j++] = samples[i] * SCALE
    this.pendingLength = needed
  }

  /** Blends the input back in, lined up with the denoised frame */
  private mixDry(input: Float32Array, frame: Float32Array) {
    const { dry, strength } = this
    dry.set(input, RNNOISE_DELAY)
    for (let i = 0; i < frame.length; i++) {
      frame[i] = frame[i] * strength + dry[i] * (1 - strength)
    }
    dry.copyWithin(0, RNNOISE_FRAME_SIZE)
  }

  private consume(count: number) {
    if (count === 0) return
    this.pending.copyWithin(0, count, this.pendingLength)
    this.pendingLength -= count
  }
}
