/**
 * Sample rate conversion for mono float samples, the one every Micdrop
 * package uses: the microphone going to 16 kHz, the assistant voice going to
 * the rate of the speaker, phone lines, codecs and models.
 *
 * Going down, everything the lower rate cannot hold is filtered out first, or
 * it would fold back into the band as a hiss. Going up, nothing is added above
 * the band of the input. Both run a Blackman windowed sinc.
 */

/**
 * Half the width of every filter, in samples of the lower rate: 1.5 ms at
 * 16 kHz, 3 ms on an 8 kHz phone line. The stream lags by that much, and the
 * band it keeps reaches up to 90 % of the Nyquist frequency of that rate.
 */
const HALF_WIDTH = 24

/**
 * Cutoff, as a fraction of the Nyquist frequency of the lower rate. What sits
 * above it folds back onto the top of the band only, which a voice barely
 * uses, and leaves the whole voice band untouched.
 */
const CUTOFF = 0.97

/** Steps of the kernel table between two samples */
const PHASES = 256

/**
 * Streaming resampler for mono float samples, fed chunk by chunk. Feeding a
 * stream in chunks of any size gives the same samples as feeding it at once.
 *
 * Between rates that divide each other, 8 or 16 kHz and 48 kHz, a polyphase
 * filter computes only the samples it keeps. Other ratios, 44.1 kHz to 16 kHz
 * for instance, go through a band limited interpolation. Either way the
 * output lags the input by 24 samples of the lower rate, 1.5 ms at 16 kHz.
 */
export class Resampler {
  private readonly impl?: {
    process(input: Float32Array): Float32Array
    reset(): void
  }

  constructor(
    readonly inRate: number,
    readonly outRate: number
  ) {
    if (
      !Number.isFinite(inRate) ||
      !Number.isFinite(outRate) ||
      inRate <= 0 ||
      outRate <= 0
    ) {
      throw new Error(`Resampler: invalid rates ${inRate} -> ${outRate}`)
    }
    if (inRate === outRate) return
    if (outRate % inRate === 0) {
      const factor = outRate / inRate
      this.impl = new Upsampler(factor, lowPassTaps(factor))
    } else if (inRate % outRate === 0) {
      const factor = inRate / outRate
      this.impl = new Downsampler(factor, lowPassTaps(factor))
    } else {
      this.impl = new Interpolator(inRate, outRate)
    }
  }

  /**
   * Resamples the next chunk of the stream
   * @param input - The next samples, at `inRate`
   * @returns The samples that are ready, at `outRate`, or `input` itself when
   * both rates match
   */
  process(input: Float32Array): Float32Array {
    if (!this.impl || input.length === 0) return input
    return this.impl.process(input)
  }

  /** Forgets the stream, to resample a new one that does not follow it */
  reset() {
    this.impl?.reset()
  }
}

/**
 * Resamples a whole buffer at once, with the same filtering as
 * {@link Resampler} and no delay: the output starts with the input, and holds
 * `round(length * outputRate / inputRate)` samples. For a stream, use a
 * `Resampler`, which carries the filter from one chunk to the next.
 * @param input - Mono samples
 * @param inputRate - Sample rate of `input`, in Hz
 * @param outputRate - Wanted sample rate, in Hz
 * @returns The resampled samples, or `input` itself when both rates match
 */
export function resample(
  input: Float32Array,
  inputRate: number,
  outputRate: number
): Float32Array {
  if (inputRate === outputRate || input.length === 0) return input
  const step = inputRate / outputRate
  const kernel = getKernel(step)
  const output = new Float32Array(Math.round(input.length / step))
  const last = input.length - 1
  for (let m = 0; m < output.length; m++) {
    const p = m * step
    const from = Math.max(0, Math.ceil(p - kernel.width))
    const to = Math.min(last, Math.floor(p + kernel.width))
    let acc = 0
    for (let k = from; k <= to; k++) acc += input[k] * kernel.at(k - p)
    output[m] = acc
  }
  return output
}

/**
 * Taps of a windowed sinc low pass at the higher rate, with unity gain
 * @param factor - How many samples of the higher rate make one of the lower
 */
function lowPassTaps(factor: number): Float32Array {
  const length = 2 * HALF_WIDTH * factor
  const cutoff = (CUTOFF * 0.5) / factor
  const taps = new Float32Array(length)
  const middle = (length - 1) / 2
  let sum = 0
  for (let n = 0; n < length; n++) {
    const x = n - middle
    const sinc =
      x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x)
    taps[n] = sinc * blackman(n / (length - 1))
    sum += taps[n]
  }
  for (let n = 0; n < length; n++) taps[n] /= sum
  return taps
}

/** The Blackman window, from 0 to 1 across its length */
function blackman(t: number): number {
  const a = 2 * Math.PI * t
  return 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a)
}

/**
 * The impulse response of a band limited interpolation, for one ratio: a
 * windowed sinc that also filters out what the lower rate cannot hold, read
 * from a table with a linear interpolation between its steps
 */
interface Kernel {
  /** How far it reaches on each side, in input samples */
  width: number
  /** Its weight for an input sample this far from the output position */
  at(distance: number): number
}

const kernels = new Map<number, Kernel>()

function getKernel(step: number): Kernel {
  const cached = kernels.get(step)
  if (cached) return cached
  // Scaled to the lower of the two rates, so a downsampling also filters
  const scale = Math.max(1, step)
  const cutoff = CUTOFF / scale
  const width = HALF_WIDTH * scale
  const resolution = PHASES / scale
  const size = Math.ceil(width * resolution) + 2
  const table = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const t = i / resolution
    if (t >= width) break
    const x = Math.PI * cutoff * t
    const sinc = t === 0 ? 1 : Math.sin(x) / x
    table[i] = cutoff * sinc * blackman(0.5 + t / (2 * width))
  }
  const kernel: Kernel = {
    width,
    at(distance) {
      const position = Math.abs(distance) * resolution
      const index = Math.floor(position)
      if (index + 1 >= size) return 0
      return (
        table[index] + (table[index + 1] - table[index]) * (position - index)
      )
    },
  }
  kernels.set(step, kernel)
  return kernel
}

/** Keeps the last samples of a stream in front of the next chunk */
class History {
  private samples: Float32Array

  constructor(private readonly length: number) {
    this.samples = new Float32Array(length)
  }

  /** The kept samples followed by `input`, and keeps the end for next time */
  prepend(input: Float32Array): Float32Array {
    const joined = new Float32Array(this.length + input.length)
    joined.set(this.samples)
    joined.set(input, this.length)
    this.samples = joined.slice(joined.length - this.length)
    return joined
  }

  reset() {
    this.samples.fill(0)
  }
}

/** Multiplies the rate by a whole factor, with a polyphase filter */
class Upsampler {
  // Taps split by phase, reversed, and scaled by the factor
  private readonly phases: Float32Array[]
  private readonly history: History
  private readonly span: number

  constructor(
    private readonly factor: number,
    taps: Float32Array
  ) {
    this.span = Math.ceil(taps.length / factor)
    this.phases = []
    for (let p = 0; p < factor; p++) {
      const phase = new Float32Array(this.span)
      for (let j = 0; j < this.span; j++) {
        const k = p + j * factor
        phase[this.span - 1 - j] = k < taps.length ? taps[k] * factor : 0
      }
      this.phases.push(phase)
    }
    this.history = new History(this.span - 1)
  }

  process(input: Float32Array): Float32Array {
    const { factor, phases, span } = this
    const x = this.history.prepend(input)
    const out = new Float32Array(input.length * factor)
    let o = 0
    for (let i = 0; i < input.length; i++) {
      for (let p = 0; p < factor; p++) {
        const phase = phases[p]
        let acc = 0
        for (let j = 0; j < span; j++) acc += phase[j] * x[i + j]
        out[o++] = acc
      }
    }
    return out
  }

  reset() {
    this.history.reset()
  }
}

/** Divides the rate by a whole factor, filtering only the samples it keeps */
class Downsampler {
  private readonly taps: Float32Array
  private readonly history: History
  // Samples to skip in the next chunk before the next one kept
  private offset = 0

  constructor(
    private readonly factor: number,
    taps: Float32Array
  ) {
    this.taps = taps.slice().reverse()
    this.history = new History(taps.length - 1)
  }

  process(input: Float32Array): Float32Array {
    const { factor, taps } = this
    const x = this.history.prepend(input)
    const count = Math.max(0, Math.ceil((input.length - this.offset) / factor))
    const out = new Float32Array(count)
    for (let m = 0; m < count; m++) {
      const start = this.offset + m * factor
      let acc = 0
      for (let k = 0; k < taps.length; k++) acc += taps[k] * x[start + k]
      out[m] = acc
    }
    this.offset = this.offset + count * factor - input.length
    return out
  }

  reset() {
    this.history.reset()
    this.offset = 0
  }
}

/**
 * Any other ratio, by band limited interpolation: each output sample is the
 * sum of the input samples around its position, weighted by the kernel. It
 * waits for the samples the kernel reaches after a position to compute it.
 */
class Interpolator {
  private readonly kernel: Kernel
  private readonly reach: number
  // Input samples still needed, the first at index `start`
  private buffer = new Float32Array(0)
  private start = 0
  // Index of the next output sample. Its position in input samples is
  // computed from it rather than added up, so no rounding error builds up
  // and the chunks a stream comes in change nothing.
  private next = 0

  constructor(
    private readonly inRate: number,
    private readonly outRate: number
  ) {
    this.kernel = getKernel(inRate / outRate)
    this.reach = Math.ceil(this.kernel.width)
    this.reset()
  }

  reset() {
    // Silence before the stream, so the first samples have a past
    this.buffer = new Float32Array(this.reach)
    this.start = -this.reach
    this.next = 0
  }

  process(input: Float32Array): Float32Array {
    const { kernel, reach, inRate, outRate } = this
    const buffer = new Float32Array(this.buffer.length + input.length)
    buffer.set(this.buffer)
    buffer.set(input, this.buffer.length)
    const end = this.start + buffer.length // First index not received yet
    // Output samples whose kernel the received input covers, in whole
    // numbers: position n * inRate / outRate below end - reach
    const limit = (end - reach) * outRate
    const last = limit > 0 ? Math.ceil(limit / inRate) : 0
    const count = Math.max(0, last - this.next)
    const out = new Float32Array(count)
    for (let m = 0; m < count; m++) {
      const p = ((this.next + m) * inRate) / outRate
      const from = Math.ceil(p - kernel.width)
      const to = Math.floor(p + kernel.width)
      let acc = 0
      for (let k = from; k <= to; k++) {
        acc += buffer[k - this.start] * kernel.at(k - p)
      }
      out[m] = acc
    }
    this.next += count
    // Keep what the next positions reach back to
    const p = (this.next * inRate) / outRate
    const keepFrom = Math.max(this.start, Math.ceil(p - kernel.width))
    this.buffer = buffer.slice(keepFrom - this.start)
    this.start = keepFrom
    return out
  }
}
