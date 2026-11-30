import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { resample, Resampler } from '../src/resampler'

/** A sine of the given amplitude, `seconds` long */
function tone(
  frequency: number,
  sampleRate: number,
  seconds = 0.5,
  amplitude = 0.5
): Float32Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < samples.length; i++) {
    samples[i] =
      amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate)
  }
  return samples
}

/**
 * Amplitude of one frequency in the samples, by the Goertzel algorithm, over
 * the middle of the buffer so the filters have settled
 */
function amplitudeAt(
  samples: Float32Array,
  frequency: number,
  sampleRate: number
): number {
  const from = Math.floor(samples.length * 0.2)
  const to = Math.floor(samples.length * 0.8)
  const n = to - from
  const w = (2 * Math.PI * frequency) / sampleRate
  let s1 = 0
  let s2 = 0
  for (let i = from; i < to; i++) {
    const s = samples[i] + 2 * Math.cos(w) * s1 - s2
    s2 = s1
    s1 = s
  }
  const power = s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2
  return (2 * Math.sqrt(power)) / n
}

/** Feeds a stream through a resampler in chunks of random sizes */
function inChunks(resampler: Resampler, input: Float32Array): Float32Array {
  const parts: Float32Array[] = []
  let offset = 0
  let seed = 7
  while (offset < input.length) {
    seed = (seed * 16807) % 2147483647
    const size = 1 + (seed % 700)
    parts.push(resampler.process(input.subarray(offset, offset + size)))
    offset += size
  }
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const output = new Float32Array(length)
  let at = 0
  for (const part of parts) {
    output.set(part, at)
    at += part.length
  }
  return output
}

const dB = (ratio: number) => 20 * Math.log10(ratio)

// Every ratio Micdrop meets: microphones, speakers, providers, phone lines
const RATIOS: Array<[number, number]> = [
  [48000, 16000],
  [44100, 16000],
  [16000, 48000],
  [16000, 44100],
  [24000, 16000],
  [16000, 24000],
  [24000, 48000],
  [16000, 8000],
  [8000, 16000],
  [22050, 16000],
]

describe('Resampler', () => {
  it('hands back the same samples when both rates match', () => {
    const input = tone(440, 16000)
    assert.equal(new Resampler(16000, 16000).process(input), input)
  })

  it('refuses a rate that is not a positive number', () => {
    assert.throws(() => new Resampler(0, 16000))
    assert.throws(() => new Resampler(16000, NaN))
  })

  for (const [inRate, outRate] of RATIOS) {
    describe(`${inRate} Hz to ${outRate} Hz`, () => {
      it('gives the same samples whatever the size of the chunks', () => {
        const input = tone(1000, inRate, 0.3)
        const whole = new Resampler(inRate, outRate).process(input)
        const chunked = inChunks(new Resampler(inRate, outRate), input)
        assert.equal(chunked.length, whole.length)
        for (let i = 0; i < whole.length; i++) {
          assert.ok(
            Math.abs(chunked[i] - whole[i]) < 1e-5,
            `sample ${i}: ${chunked[i]} against ${whole[i]}`
          )
        }
      })

      it('keeps the voice band, up to the edge of a phone line', () => {
        for (const frequency of [300, 1000, 3000, 3400]) {
          const output = new Resampler(inRate, outRate).process(
            tone(frequency, inRate)
          )
          const level = amplitudeAt(output, frequency, outRate)
          assert.ok(
            Math.abs(dB(level / 0.5)) < 0.5,
            `${frequency} Hz comes out at ${dB(level / 0.5).toFixed(2)} dB`
          )
        }
      })

      it('hears an input sample 24 samples of the lower rate later', () => {
        // An impulse fed one sample at a time: its peak comes out once the
        // input has moved on by the delay
        const resampler = new Resampler(inRate, outRate)
        const at = Math.round(0.01 * inRate)
        const fedAt: number[] = []
        const output: number[] = []
        for (let i = 0; i < Math.round(0.03 * inRate); i++) {
          const sample = new Float32Array([i === at ? 1 : 0])
          for (const value of resampler.process(sample)) {
            output.push(value)
            fedAt.push(i)
          }
        }
        let peak = 0
        for (let i = 1; i < output.length; i++) {
          if (Math.abs(output[i]) > Math.abs(output[peak])) peak = i
        }
        const lag = ((fedAt[peak] - at) * Math.min(inRate, outRate)) / inRate
        assert.ok(Math.abs(lag - 24) <= 1.5, `${lag.toFixed(1)} samples`)
      })
    })
  }

  for (const [inRate, outRate] of RATIOS.filter(([a, b]) => a > b)) {
    it(`filters out what ${outRate} Hz cannot hold, from ${inRate} Hz`, () => {
      // Far enough above the new Nyquist frequency to fold well inside the band
      const frequency = outRate * 0.62
      const folded = outRate - frequency
      const output = new Resampler(inRate, outRate).process(
        tone(frequency, inRate)
      )
      const level = amplitudeAt(output, folded, outRate)
      assert.ok(dB(level / 0.5) < -40, `${dB(level / 0.5).toFixed(1)} dB`)
    })
  }

  for (const [inRate, outRate] of RATIOS.filter(([a, b]) => a < b)) {
    it(`adds nothing above the band of ${inRate} Hz, at ${outRate} Hz`, () => {
      const frequency = inRate * 0.4
      const image = inRate - frequency
      const output = new Resampler(inRate, outRate).process(
        tone(frequency, inRate)
      )
      const level = amplitudeAt(output, image, outRate)
      assert.ok(dB(level / 0.5) < -40, `${dB(level / 0.5).toFixed(1)} dB`)
    })
  }

  it('starts over after a reset', () => {
    const resampler = new Resampler(44100, 16000)
    const input = tone(1000, 44100, 0.1)
    const first = resampler.process(input)
    resampler.reset()
    const second = resampler.process(input)
    assert.deepEqual(Array.from(second), Array.from(first))
  })
})

describe('resample', () => {
  it('hands back the same samples when both rates match', () => {
    const input = tone(440, 16000)
    assert.equal(resample(input, 16000, 16000), input)
  })

  it('scales the length by the ratio of the rates', () => {
    assert.equal(resample(new Float32Array(4800), 48000, 16000).length, 1600)
    assert.equal(resample(new Float32Array(441), 44100, 16000).length, 160)
    assert.equal(resample(new Float32Array(3), 16000, 48000).length, 9)
  })

  for (const [inRate, outRate] of RATIOS) {
    it(`keeps the signal in place from ${inRate} Hz to ${outRate} Hz`, () => {
      const output = resample(tone(1000, inRate), inRate, outRate)
      const expected = tone(1000, outRate)
      // Away from the edges, where the kernel runs out of samples
      const margin = Math.ceil(outRate * 0.005)
      let error = 0
      for (let i = margin; i < output.length - margin; i++) {
        error = Math.max(error, Math.abs(output[i] - expected[i]))
      }
      assert.ok(error < 0.01, `off by up to ${error.toFixed(4)}`)
    })
  }

  it('filters out what the lower rate cannot hold', () => {
    const output = resample(tone(10000, 48000), 48000, 16000)
    assert.ok(dB(amplitudeAt(output, 6000, 16000) / 0.5) < -40)
  })
})
