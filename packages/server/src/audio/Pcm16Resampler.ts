/**
 * Streaming linear-interpolation resampler for PCM16 mono audio.
 *
 * Works in both directions (up or downsampling). It is stateful: it handles
 * arbitrary byte boundaries (a network chunk can split a 16-bit sample) and
 * keeps the fractional sample position continuous across chunks, so feeding a
 * stream chunk by chunk yields the same result as resampling it in one go.
 *
 * Downsampling first removes what the lower rate cannot hold, with a low pass
 * filter: a voice at 24 kHz brought down to a phone line at 8 kHz would
 * otherwise fold its sibilants back into the band as a metallic hiss.
 *
 * Providers use it to bridge the 16kHz PCM16 the Micdrop client records with
 * the rate their API reads, like OpenaiSTT (16kHz -> 24kHz, the GA Realtime API
 * requires >= 24kHz), and telephony transports to bring a voice to the 8 kHz
 * of a phone line.
 */
export class Pcm16Resampler {
  private readonly step: number
  private readonly filter?: LowPassFilter
  // Half a sample left by a chunk that split it
  private oddByte?: number
  // Last sample of the previous chunk, which the next interpolation needs
  private previous?: number
  private pos = 0 // Fractional position, from the previous sample

  constructor(inRate: number, outRate: number) {
    this.step = inRate / outRate
    if (outRate < inRate) {
      // Cut a little under the new Nyquist frequency
      this.filter = new LowPassFilter((0.45 * outRate) / inRate)
    }
  }

  // Reset to the initial state, to resample a new independent stream
  // (e.g. resending buffered audio after a reconnection).
  reset() {
    this.oddByte = undefined
    this.previous = undefined
    this.pos = 0
    this.filter?.reset()
  }

  process(chunk: Buffer): Buffer {
    let samples = this.readSamples(chunk)
    if (samples.length === 0) return Buffer.alloc(0)
    if (this.filter) samples = this.filter.process(samples)
    if (this.step === 1) return toBuffer(samples)

    // The previous sample comes first, so the interpolation spans chunks
    const hasPrevious = this.previous !== undefined
    const input = hasPrevious ? new Float64Array(samples.length + 1) : samples
    if (hasPrevious) {
      input[0] = this.previous!
      input.set(samples, 1)
    }

    const out: number[] = []
    let p = this.pos
    while (Math.floor(p) + 1 < input.length) {
      const i = Math.floor(p)
      const frac = p - i
      out.push(input[i] + (input[i + 1] - input[i]) * frac)
      p += this.step
    }

    // Carry the position relative to the last sample, which stays needed
    const last = input.length - 1
    this.pos = p - last
    this.previous = input[last]
    return toBuffer(out)
  }

  /** Reads whole samples, keeping a split one for the next chunk */
  private readSamples(chunk: Buffer): Float64Array {
    let bytes = chunk
    if (this.oddByte !== undefined) {
      bytes = Buffer.concat([Buffer.from([this.oddByte]), chunk])
      this.oddByte = undefined
    }
    const count = Math.floor(bytes.length / 2)
    if (bytes.length % 2 === 1) this.oddByte = bytes[bytes.length - 1]
    const samples = new Float64Array(count)
    for (let i = 0; i < count; i++) samples[i] = bytes.readInt16LE(i * 2)
    return samples
  }
}

const FILTER_TAPS = 63

/**
 * A windowed sinc low pass filter, applied as the samples stream through. It
 * delays the audio by half its length, 1.3 ms at 24 kHz.
 */
class LowPassFilter {
  private readonly taps: Float64Array
  private history: Float64Array

  /**
   * @param cutoff - Cutoff frequency, as a fraction of the sample rate
   */
  constructor(cutoff: number) {
    const taps = new Float64Array(FILTER_TAPS)
    const middle = (FILTER_TAPS - 1) / 2
    let sum = 0
    for (let n = 0; n < FILTER_TAPS; n++) {
      const x = n - middle
      const sinc =
        x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x)
      // Blackman window
      const a = (2 * Math.PI * n) / (FILTER_TAPS - 1)
      const window = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a)
      taps[n] = sinc * window
      sum += taps[n]
    }
    // Unity gain at low frequencies
    for (let n = 0; n < FILTER_TAPS; n++) taps[n] /= sum
    this.taps = taps
    this.history = new Float64Array(FILTER_TAPS - 1)
  }

  process(samples: Float64Array): Float64Array {
    const length = FILTER_TAPS - 1
    const input = new Float64Array(length + samples.length)
    input.set(this.history)
    input.set(samples, length)
    const output = new Float64Array(samples.length)
    for (let i = 0; i < samples.length; i++) {
      let acc = 0
      for (let k = 0; k < FILTER_TAPS; k++) {
        acc += input[i + k] * this.taps[FILTER_TAPS - 1 - k]
      }
      output[i] = acc
    }
    this.history = input.slice(input.length - length)
    return output
  }

  reset() {
    this.history.fill(0)
  }
}

function toBuffer(samples: ArrayLike<number>): Buffer {
  const buffer = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.round(samples[i])
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, value)), i * 2)
  }
  return buffer
}
