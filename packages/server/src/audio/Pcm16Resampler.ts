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
 * Upsampling interpolates with a windowed sinc, which keeps the whole band of
 * the input and adds nothing above it. A phone line at 8 kHz brought to the
 * 16 kHz of a speech to text keeps its consonants up to 3.4 kHz, where a
 * straight line between samples would dull them and mirror them above 4 kHz.
 * It delays the audio by 32 input samples, 4 ms at 8 kHz.
 *
 * Providers use it to bridge the 16kHz PCM16 the Micdrop client records with
 * the rate their API reads, like OpenaiSTT (16kHz -> 24kHz, the GA Realtime API
 * requires >= 24kHz), and telephony transports to bring a voice to the 8 kHz
 * of a phone line.
 */
export class Pcm16Resampler {
  private readonly step: number
  private readonly filter?: LowPassFilter
  private readonly interpolator?: SincInterpolator
  // Half a sample left by a chunk that split it
  private oddByte?: number
  // Last sample of the previous chunk, which the next interpolation needs
  private previous?: number
  private pos = 0 // Fractional position, from the previous sample

  constructor(inRate: number, outRate: number) {
    this.step = inRate / outRate
    if (!Number.isFinite(inRate) || !Number.isFinite(outRate)) {
      throw new Error(`Pcm16Resampler: invalid rates ${inRate} -> ${outRate}`)
    }
    if (inRate <= 0 || outRate <= 0) {
      throw new Error(`Pcm16Resampler: invalid rates ${inRate} -> ${outRate}`)
    }
    if (outRate < inRate) {
      // Cut a little under the new Nyquist frequency
      this.filter = new LowPassFilter((0.45 * outRate) / inRate)
    } else if (outRate > inRate) {
      this.interpolator = new SincInterpolator(this.step)
    }
  }

  // Reset to the initial state, to resample a new independent stream
  // (e.g. resending buffered audio after a reconnection).
  reset() {
    this.oddByte = undefined
    this.previous = undefined
    this.pos = 0
    this.filter?.reset()
    this.interpolator?.reset()
  }

  process(chunk: Buffer): Buffer {
    let samples = this.readSamples(chunk)
    if (samples.length === 0) return Buffer.alloc(0)
    if (this.interpolator) return toBuffer(this.interpolator.process(samples))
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
        x === 0
          ? 2 * cutoff
          : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x)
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

// Input samples on each side of an interpolated one
const SINC_HALF_TAPS = 32
// Steps of the interpolation table between two input samples
const SINC_PHASES = 256
// Cutoff, as a fraction of the Nyquist frequency of the input
const SINC_CUTOFF = 0.94

/**
 * The impulse response of the interpolation, a Blackman windowed sinc, read
 * from a table: one value per phase, from 0 to SINC_HALF_TAPS samples away
 */
let sincTable: Float64Array | undefined
function getSincTable(): Float64Array {
  if (sincTable) return sincTable
  const size = SINC_HALF_TAPS * SINC_PHASES + 2
  sincTable = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const t = i / SINC_PHASES
    if (t >= SINC_HALF_TAPS) continue
    const x = Math.PI * SINC_CUTOFF * t
    const sinc = t === 0 ? 1 : Math.sin(x) / x
    // Blackman window over [-SINC_HALF_TAPS, SINC_HALF_TAPS]
    const a = (Math.PI * (t + SINC_HALF_TAPS)) / SINC_HALF_TAPS
    const window = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a)
    sincTable[i] = SINC_CUTOFF * sinc * window
  }
  return sincTable
}

/**
 * Band limited interpolation, as the samples stream through: each output
 * sample is the sum of the input samples around it, weighted by a windowed
 * sinc. It waits for SINC_HALF_TAPS samples after a position to compute it.
 */
class SincInterpolator {
  private readonly table = getSincTable()
  // Input samples still needed, the first at index `start`
  private buffer = new Float64Array(0)
  private start = 0
  // Position of the next output sample, in input samples
  private pos = 0

  constructor(private readonly step: number) {
    this.reset()
  }

  reset() {
    // Silence before the stream, so the first samples have a past
    this.buffer = new Float64Array(SINC_HALF_TAPS - 1)
    this.start = -(SINC_HALF_TAPS - 1)
    this.pos = 0
  }

  process(samples: Float64Array): number[] {
    const buffer = new Float64Array(this.buffer.length + samples.length)
    buffer.set(this.buffer)
    buffer.set(samples, this.buffer.length)
    const end = this.start + buffer.length // First index not received yet
    const table = this.table
    const out: number[] = []
    let p = this.pos
    while (Math.floor(p) + SINC_HALF_TAPS < end) {
      const i = Math.floor(p)
      const frac = p - i
      let acc = 0
      for (let k = i - SINC_HALF_TAPS + 1; k <= i + SINC_HALF_TAPS; k++) {
        const distance = Math.abs(k - i - frac) * SINC_PHASES
        const index = Math.floor(distance)
        const weight =
          table[index] + (table[index + 1] - table[index]) * (distance - index)
        acc += buffer[k - this.start] * weight
      }
      out.push(acc)
      p += this.step
    }
    // Keep what the next positions reach back to
    const keepFrom = Math.floor(p) - SINC_HALF_TAPS + 1
    this.buffer = buffer.slice(Math.max(0, keepFrom - this.start))
    this.start = Math.max(this.start, keepFrom)
    this.pos = p
    return out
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
