/** Deterministic noise, so a failing test fails every time */
export function random(seed = 1) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/** White noise, uniform in [-amplitude, amplitude] */
export function whiteNoise(
  seconds: number,
  sampleRate: number,
  amplitude: number,
  seed = 1
): Float32Array {
  const next = random(seed)
  const out = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < out.length; i++) out[i] = (next() * 2 - 1) * amplitude
  return out
}

/**
 * Something that sounds like a voice to a denoiser: a pitch that wanders
 * around 140 Hz, harmonics shaped by two formants, and syllables four times a
 * second.
 */
export function voiceLike(
  seconds: number,
  sampleRate: number,
  amplitude = 0.3
): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate))
  const formants = [
    { f: 700, bw: 130 },
    { f: 1220, bw: 70 },
    { f: 2600, bw: 160 },
  ]
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate
    const f0 = 140 + 20 * Math.sin(2 * Math.PI * 0.7 * t)
    phase += (2 * Math.PI * f0) / sampleRate
    let sample = 0
    for (let h = 1; h * f0 < Math.min(4000, sampleRate / 2); h++) {
      const freq = h * f0
      let gain = 0
      for (const { f, bw } of formants) {
        gain += 1 / (1 + ((freq - f) / bw) ** 2)
      }
      sample += (gain / h ** 0.5) * Math.sin(h * phase)
    }
    // Syllables: on for most of each 250 ms, with soft edges
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 4 * t)) ** 0.5
    out[i] = sample * syllable
  }
  let max = 0
  for (const s of out) max = Math.max(max, Math.abs(s))
  for (let i = 0; i < out.length; i++) out[i] *= amplitude / max
  return out
}

export function add(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(Math.min(a.length, b.length))
  for (let i = 0; i < out.length; i++) out[i] = a[i] + b[i]
  return out
}

export function concat(...chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/** Mean power, in decibels */
export function powerDb(samples: Float32Array): number {
  let sum = 0
  for (const s of samples) sum += s * s
  return 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-20)
}

/** Runs a whole signal through a filter, in chunks of `chunk` samples */
export async function filterAll(
  filter: {
    process(f: Float32Array, rate: number): Float32Array | Promise<Float32Array>
  },
  signal: Float32Array,
  sampleRate: number,
  chunk: number
): Promise<Float32Array> {
  const outputs: Float32Array[] = []
  for (let i = 0; i < signal.length; i += chunk) {
    outputs.push(
      await filter.process(signal.subarray(i, i + chunk), sampleRate)
    )
  }
  return concat(...outputs)
}

/** The shift, in samples, that best lines `output` up with `input` */
export function delayOf(
  input: Float32Array,
  output: Float32Array,
  maxShift: number
): number {
  let best = 0
  let bestScore = -Infinity
  for (let shift = 0; shift <= maxShift; shift++) {
    let score = 0
    const n = Math.min(input.length, output.length - shift)
    for (let i = 0; i < n; i++) score += input[i] * output[i + shift]
    if (score > bestScore) {
      bestScore = score
      best = shift
    }
  }
  return best
}
