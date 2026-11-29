/**
 * Length of the low pass filter, at the higher of the two rates: 1 ms at
 * 48 kHz, and a delay of half that
 */
const TAPS = 96

/**
 * Streaming resampler for mono float samples, fed chunk by chunk.
 *
 * Between rates that divide each other, 8 or 16 kHz and 48 kHz, it inserts or
 * drops samples and runs a windowed sinc low pass at the lower rate, computing
 * only the samples it keeps. Other rates go through a linear interpolation
 * with the same low pass, after it when going up and before it when going
 * down.
 */
export class FloatResampler {
  private readonly impl?: {
    process(input: Float32Array): Float32Array
    reset(): void
  }

  constructor(
    readonly inRate: number,
    readonly outRate: number
  ) {
    if (inRate === outRate) return
    const cutoff =
      (0.45 * Math.min(inRate, outRate)) / Math.max(inRate, outRate)
    const taps = lowPassTaps(cutoff)
    if (outRate % inRate === 0) {
      this.impl = new Upsampler(outRate / inRate, taps)
    } else if (inRate % outRate === 0) {
      this.impl = new Downsampler(inRate / outRate, taps)
    } else {
      this.impl = new LinearResampler(inRate / outRate, taps)
    }
  }

  process(input: Float32Array): Float32Array {
    if (!this.impl || input.length === 0) return input
    return this.impl.process(input)
  }

  reset() {
    this.impl?.reset()
  }
}

/** Taps of a windowed sinc low pass, with unity gain at low frequencies */
function lowPassTaps(cutoff: number): Float32Array {
  const taps = new Float32Array(TAPS)
  const middle = (TAPS - 1) / 2
  let sum = 0
  for (let n = 0; n < TAPS; n++) {
    const x = n - middle
    const sinc =
      x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x)
    // Blackman window
    const a = (2 * Math.PI * n) / (TAPS - 1)
    taps[n] = sinc * (0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a))
    sum += taps[n]
  }
  for (let n = 0; n < TAPS; n++) taps[n] /= sum
  return taps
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

/** Any other ratio, by linear interpolation around the low pass */
class LinearResampler {
  private readonly history: History
  private readonly filterAfter: boolean
  private previous = 0
  private pos = 0

  constructor(
    private readonly step: number,
    private readonly taps: Float32Array
  ) {
    this.history = new History(taps.length - 1)
    this.filterAfter = step < 1
  }

  process(input: Float32Array): Float32Array {
    const samples = this.filterAfter ? input : this.filter(input)
    const out = new Float32Array(Math.ceil(samples.length / this.step) + 1)
    let count = 0
    let p = this.pos
    // Position p counts from the previous sample, which sits at index -1
    while (p < samples.length) {
      const i = Math.floor(p)
      const a = i === 0 ? this.previous : samples[i - 1]
      out[count++] = a + (samples[i] - a) * (p - i)
      p += this.step
    }
    this.pos = p - samples.length
    this.previous = samples[samples.length - 1]
    const output = out.subarray(0, count)
    return this.filterAfter ? this.filter(output) : output
  }

  reset() {
    this.history.reset()
    this.previous = 0
    this.pos = 0
  }

  private filter(samples: Float32Array): Float32Array {
    const { taps } = this
    const x = this.history.prepend(samples)
    const out = new Float32Array(samples.length)
    for (let i = 0; i < samples.length; i++) {
      let acc = 0
      for (let k = 0; k < taps.length; k++)
        acc += taps[taps.length - 1 - k] * x[i + k]
      out[i] = acc
    }
    return out
  }
}
