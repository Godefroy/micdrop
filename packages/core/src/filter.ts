import { EventEmitter } from 'eventemitter3'

/**
 * Transforms the audio of the user before anything hears it: noise
 * suppression, echo removal, a gain.
 *
 * The server runs its filters on what the transport receives, before turn
 * detection and transcription. The client runs its own on the microphone,
 * before its VAD and before the audio leaves the device.
 *
 * `RnnoiseFilter` from `@micdrop/rnnoise` implements it, and so can anything
 * else, a vendor SDK included: the interface is structural, so a filter does
 * not need to depend on any Micdrop package.
 *
 * A filter holds the state of one stream of audio. Give each call its own.
 */
export interface AudioFilter {
  /**
   * Filters the audio received since the last call.
   *
   * A filter that works on fixed frames may hold samples back until a frame
   * is complete, and return fewer samples than it was given, or none. It must
   * keep the same delay all along, so the audio comes out at the pace it
   * went in.
   *
   * Return a promise only when the work is asynchronous. Chunks stay in order
   * either way, and a filter that answers synchronously costs no extra tick.
   * @param frames - Mono samples, in the -1..1 range
   * @param sampleRate - Sample rate of `frames`, in Hz, which does not change
   *   during a stream
   * @returns The filtered samples, at the same rate
   */
  process(
    frames: Float32Array,
    sampleRate: number
  ): Float32Array | Promise<Float32Array>

  /** Forgets the audio held back, for when the stream stops and restarts */
  reset?(): void

  /** Frees what the filter holds, once the call is over */
  destroy?(): void
}

export interface AudioFilterChainEvents {
  /** Filtered samples, in the order they went in, with their sample rate */
  Frames: [Float32Array, number]
  /**
   * A filter failed. The chunk it was given goes on unfiltered, so the call
   * keeps its audio.
   */
  Error: [unknown]
}

/**
 * Runs audio through a list of filters, one after the other, and emits what
 * comes out in the order it went in.
 *
 * Synchronous filters run in the call to `push`. As soon as one returns a
 * promise, the chunks behind it wait their turn, so an asynchronous filter
 * never reorders the audio.
 */
export class AudioFilterChain extends EventEmitter<AudioFilterChainEvents> {
  // The chunk an asynchronous filter is working on, and the ones queued behind
  private pending?: Promise<void>
  private queued = 0
  private generation = 0

  constructor(readonly filters: readonly AudioFilter[]) {
    super()
    for (const filter of filters) {
      if (typeof filter?.process !== 'function') {
        throw new Error(
          'An audio filter needs a process(frames, sampleRate) method'
        )
      }
    }
  }

  /**
   * Adds audio to filter
   * @param frames - Mono samples, in the -1..1 range
   * @param sampleRate - Sample rate of `frames`, in Hz
   */
  push(frames: Float32Array, sampleRate: number) {
    if (this.pending) {
      this.enqueue(frames, sampleRate)
      return
    }
    const result = this.run(frames, sampleRate, 0)
    if (result instanceof Promise) this.track(result, sampleRate)
    else this.output(result, sampleRate)
  }

  /** Forgets what the filters hold, and drops the chunks still waiting */
  reset() {
    this.generation++
    this.pending = undefined
    this.queued = 0
    for (const filter of this.filters) filter.reset?.()
  }

  /** Frees the filters, once the call is over */
  destroy() {
    this.generation++
    this.pending = undefined
    for (const filter of this.filters) {
      try {
        filter.destroy?.()
      } catch (error) {
        this.emit('Error', error)
      }
    }
    this.removeAllListeners()
  }

  /** Runs the filters from `index` on, synchronously while they allow it */
  private run(
    frames: Float32Array,
    sampleRate: number,
    index: number
  ): Float32Array | Promise<Float32Array> {
    let samples = frames
    for (let i = index; i < this.filters.length; i++) {
      let result: Float32Array | Promise<Float32Array>
      try {
        result = this.filters[i].process(samples, sampleRate)
      } catch (error) {
        this.emit('Error', error)
        continue
      }
      if (result instanceof Promise) {
        const input = samples
        return result.then(
          (output) => this.run(output, sampleRate, i + 1),
          (error) => {
            this.emit('Error', error)
            return this.run(input, sampleRate, i + 1)
          }
        )
      }
      samples = result
    }
    return samples
  }

  private track(result: Promise<Float32Array>, sampleRate: number) {
    const generation = this.generation
    const pending = result.then((samples) => {
      if (generation !== this.generation) return
      this.output(samples, sampleRate)
    })
    this.pending = pending
    pending.then(() => {
      if (this.pending === pending && this.queued === 0) {
        this.pending = undefined
      }
    })
  }

  private enqueue(frames: Float32Array, sampleRate: number) {
    const generation = this.generation
    this.queued++
    const pending = this.pending!.then(async () => {
      if (generation !== this.generation) return
      this.queued--
      const samples = await this.run(frames, sampleRate, 0)
      if (generation !== this.generation) return
      this.output(samples, sampleRate)
    })
    this.pending = pending
    pending.then(() => {
      if (this.pending === pending && this.queued === 0) {
        this.pending = undefined
      }
    })
  }

  private output(samples: Float32Array, sampleRate: number) {
    if (samples.length > 0) this.emit('Frames', samples, sampleRate)
  }
}
