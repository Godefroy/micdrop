import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AudioFilter } from '@micdrop/core'
import { loadRnnoise, RnnoiseFilter } from '../src'
import {
  add,
  concat,
  delayOf,
  filterAll,
  powerDb,
  voiceLike,
  whiteNoise,
} from './signals'

// The filter fits the interface Micdrop runs its filters through
const asFilter: AudioFilter = new RnnoiseFilter()
asFilter.destroy?.()

describe('RnnoiseFilter', () => {
  for (const sampleRate of [8000, 16000, 48000]) {
    it(`removes white noise at ${sampleRate} Hz, and keeps the voice`, async () => {
      await loadRnnoise()
      const filter = new RnnoiseFilter()
      // One second of noise alone, to learn it, then voice over the noise
      const noise = whiteNoise(4, sampleRate, 0.03)
      const voice = concat(
        new Float32Array(sampleRate),
        voiceLike(3, sampleRate)
      )
      const output = await filterAll(
        filter,
        add(voice, noise),
        sampleRate,
        sampleRate / 50
      )
      filter.destroy()

      // The noise alone, after the filter has had half a second to learn it
      const noiseIn = powerDb(noise.subarray(sampleRate / 2, sampleRate))
      const noiseOut = powerDb(output.subarray(sampleRate / 2, sampleRate))
      assert.ok(
        noiseIn - noiseOut > 15,
        `noise down by ${(noiseIn - noiseOut).toFixed(1)} dB`
      )

      // The voice keeps most of its power
      const voiceIn = powerDb(voice.subarray(2 * sampleRate))
      const voiceOut = powerDb(output.subarray(2 * sampleRate))
      assert.ok(
        voiceIn - voiceOut < 6,
        `voice down by ${(voiceIn - voiceOut).toFixed(1)} dB`
      )
    })
  }

  it('delays the audio by a bounded amount, whatever the chunk size', async () => {
    const sampleRate = 16000
    const voice = voiceLike(1, sampleRate)
    for (const chunk of [7, 160, 320, 1600]) {
      const filter = new RnnoiseFilter()
      const output = await filterAll(filter, voice, sampleRate, chunk)
      filter.destroy()
      // Held back: at most one frame, and the filters of the resamplers
      assert.ok(voice.length - output.length <= 160 + 2)
      // Delay of the voice through the filter, under 25 ms
      const delay = delayOf(voice, output, sampleRate * 0.04)
      assert.ok(
        (delay / sampleRate) * 1000 < 25,
        `${delay} samples of delay with chunks of ${chunk}`
      )
    }
  })

  it('answers synchronously once RNNoise is loaded', async () => {
    await loadRnnoise()
    const filter = new RnnoiseFilter()
    const result = filter.process(new Float32Array(320), 16000)
    assert.ok(result instanceof Float32Array)
    filter.destroy()
  })

  it('keeps part of the room with a lower strength', async () => {
    const sampleRate = 16000
    const run = async (signal: Float32Array, strength: number) => {
      const filter = new RnnoiseFilter({ strength })
      const out = await filterAll(filter, signal, sampleRate, 320)
      filter.destroy()
      return powerDb(out.subarray(sampleRate / 2))
    }
    const noise = whiteNoise(1, sampleRate, 0.03)
    const full = await run(noise, 1)
    const half = await run(noise, 0.5)
    const none = await run(noise, 0)
    assert.ok(half > full + 3)
    // The resamplers cut the top of the band, above 7.2 kHz
    assert.ok(Math.abs(none - powerDb(noise.subarray(sampleRate / 2))) < 1)

    // The input blended back lines up with the voice RNNoise lets through
    const voice = voiceLike(1, sampleRate)
    const voiceDry = await run(voice, 0)
    const voiceHalf = await run(voice, 0.5)
    assert.ok(Math.abs(voiceDry - voiceHalf) < 2)
  })

  it('refuses a strength out of range, and a destroyed filter', () => {
    assert.throws(() => new RnnoiseFilter({ strength: 2 }), /strength/)
    const filter = new RnnoiseFilter()
    filter.destroy()
    assert.throws(
      () => filter.process(new Float32Array(10), 16000),
      /destroyed/
    )
  })

  it('runs many calls side by side', async () => {
    const filters = Array.from({ length: 50 }, () => new RnnoiseFilter())
    const chunk = whiteNoise(0.02, 16000, 0.1)
    for (let i = 0; i < 20; i++) {
      for (const filter of filters) await filter.process(chunk, 16000)
    }
    for (const filter of filters) filter.destroy()
  })

  it('costs little CPU per second of audio', async () => {
    await loadRnnoise()
    for (const sampleRate of [8000, 16000, 48000]) {
      const filter = new RnnoiseFilter()
      const signal = add(
        voiceLike(10, sampleRate),
        whiteNoise(10, sampleRate, 0.03)
      )
      const chunk = sampleRate / 50
      // Warm up the JIT
      await filterAll(filter, signal.subarray(0, sampleRate), sampleRate, chunk)
      const start = process.hrtime.bigint()
      await filterAll(filter, signal, sampleRate, chunk)
      const ms = Number(process.hrtime.bigint() - start) / 1e6 / 10
      filter.destroy()
      console.log(
        `${sampleRate} Hz: ${ms.toFixed(2)} ms of CPU per second of audio`
      )
      // Far under real time, with room for a slow CI machine
      assert.ok(ms < 100)
    }
  })
})
