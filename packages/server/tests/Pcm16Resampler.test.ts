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

describe('Pcm16Resampler', () => {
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
    assert.ok(
      Math.abs(
        new Pcm16Resampler(16000, 24000).process(input).length / 2 - 24000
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
