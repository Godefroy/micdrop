import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Pcm16Resampler } from '../src/audio'

function tone(frequency: number, sampleRate: number, seconds: number) {
  const length = Math.round(sampleRate * seconds)
  const buffer = Buffer.alloc(length * 2)
  for (let i = 0; i < length; i++) {
    const value = 16000 * Math.sin((2 * Math.PI * frequency * i) / sampleRate)
    buffer.writeInt16LE(Math.round(value), i * 2)
  }
  return buffer
}

/** Root mean square of the samples, past the delay of the filter */
function rms(buffer: Buffer, skip = 100) {
  let sum = 0
  let count = 0
  for (let i = skip; i < buffer.length / 2; i++) {
    const sample = buffer.readInt16LE(i * 2)
    sum += sample * sample
    count++
  }
  return Math.sqrt(sum / count)
}

/** Amplitude of one frequency in the samples, past the delay of the filter */
function amplitude(buffer: Buffer, frequency: number, sampleRate: number) {
  const skip = 200
  const count = buffer.length / 2 - skip
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate)
  let s1 = 0
  let s2 = 0
  for (let i = skip; i < skip + count; i++) {
    const s = buffer.readInt16LE(i * 2) + coefficient * s1 - s2
    s2 = s1
    s1 = s
  }
  return (Math.sqrt(s1 * s1 + s2 * s2 - coefficient * s1 * s2) / count) * 2
}

describe('Pcm16Resampler', () => {
  it('upsamples the same whether fed at once or in odd sized chunks', () => {
    const input = tone(1000, 8000, 0.5)
    const whole = new Pcm16Resampler(8000, 16000).process(input)
    const resampler = new Pcm16Resampler(8000, 16000)
    const parts: Buffer[] = []
    for (let offset = 0; offset < input.length; offset += 77) {
      parts.push(resampler.process(input.subarray(offset, offset + 77)))
    }
    assert.deepEqual(Buffer.concat(parts), whole)
  })

  it('keeps the whole band of a phone line when bringing it to 16 kHz', () => {
    // Consonants live up to 3.4 kHz on a phone line
    for (const frequency of [300, 1000, 2000, 3000, 3400]) {
      const output = new Pcm16Resampler(8000, 16000).process(
        tone(frequency, 8000, 0.5)
      )
      const kept = amplitude(output, frequency, 16000) / 16000
      const mirrored = amplitude(output, 8000 - frequency, 16000) / 16000
      assert.ok(kept > 0.97 && kept < 1.03, `${frequency} Hz kept ${kept}`)
      assert.ok(mirrored < 0.01, `${frequency} Hz mirrored ${mirrored}`)
    }
  })

  it('refuses a rate that is not one', () => {
    assert.throws(() => new Pcm16Resampler(0, 16000))
    assert.throws(() => new Pcm16Resampler(8000, NaN))
  })

  it('gives the same audio whether fed at once or in odd sized chunks', () => {
    const input = tone(440, 24000, 0.5)
    const whole = new Pcm16Resampler(24000, 8000).process(input)

    const resampler = new Pcm16Resampler(24000, 8000)
    const parts: Buffer[] = []
    for (let offset = 0; offset < input.length; offset += 333) {
      parts.push(resampler.process(input.subarray(offset, offset + 333)))
    }
    assert.deepEqual(Buffer.concat(parts), whole)
  })

  it('changes the length by the ratio of the rates', () => {
    const input = tone(440, 16000, 1)
    // Between rates that do not divide each other, the interpolation holds
    // back the 24 input samples it looks ahead, 36 at 24 kHz
    assert.ok(
      Math.abs(
        new Pcm16Resampler(16000, 24000).process(input).length / 2 -
          (24000 - 36)
      ) <= 2
    )
    assert.ok(
      Math.abs(
        new Pcm16Resampler(16000, 8000).process(input).length / 2 - 8000
      ) <= 2
    )
  })

  it('keeps a voice band tone when bringing 24 kHz down to a phone line', () => {
    const output = new Pcm16Resampler(24000, 8000).process(
      tone(1000, 24000, 0.5)
    )
    const ratio = rms(output) / (16000 / Math.SQRT2)
    assert.ok(ratio > 0.9 && ratio < 1.1, `kept ${ratio}`)
  })

  it('removes what 8 kHz cannot hold instead of folding it back', () => {
    // A 6 kHz sibilant would come back as a 2 kHz whistle without the filter
    const output = new Pcm16Resampler(24000, 8000).process(
      tone(6000, 24000, 0.5)
    )
    const ratio = rms(output) / (16000 / Math.SQRT2)
    assert.ok(ratio < 0.05, `left ${ratio}`)
  })
})
