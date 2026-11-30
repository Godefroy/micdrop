import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { AudioFilter, AudioFilterChain } from '../src'

const gain = (factor: number): AudioFilter => ({
  process: (frames) => frames.map((sample) => sample * factor),
})

const delayed = (factor: number, ms: number): AudioFilter => ({
  process: (frames) =>
    new Promise((resolve) =>
      setTimeout(() => resolve(frames.map((s) => s * factor)), ms)
    ),
})

function collect(chain: AudioFilterChain) {
  const out: number[][] = []
  chain.on('Frames', (frames) => out.push(Array.from(frames)))
  return out
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

describe('AudioFilterChain', () => {
  it('runs synchronous filters in order, within push', () => {
    const chain = new AudioFilterChain([
      gain(2),
      { process: (f) => f.map((s) => s + 1) },
    ])
    const out = collect(chain)
    chain.push(new Float32Array([0.25]), 16000)
    assert.deepEqual(out, [[1.5]])
  })

  it('keeps the order of chunks behind an asynchronous filter', async () => {
    let call = 0
    // The first chunk takes longer than the next ones
    const slowFirst: AudioFilter = {
      process: (frames) =>
        new Promise((resolve) =>
          setTimeout(() => resolve(frames), call++ === 0 ? 30 : 1)
        ),
    }
    const chain = new AudioFilterChain([gain(2), slowFirst, gain(10)])
    const out = collect(chain)
    chain.push(new Float32Array([0.01]), 16000)
    chain.push(new Float32Array([0.02]), 16000)
    chain.push(new Float32Array([0.03]), 16000)
    for (let i = 0; i < 200 && out.length < 3; i++) await tick(5)
    assert.deepEqual(
      out.map((chunk) => Math.round(chunk[0] * 100) / 100),
      [0.2, 0.4, 0.6]
    )
  })

  it('goes back to synchronous once the queue is empty', async () => {
    let async = true
    const sometimes: AudioFilter = {
      process: (frames) => (async ? Promise.resolve(frames) : frames),
    }
    const chain = new AudioFilterChain([sometimes])
    const out = collect(chain)
    chain.push(new Float32Array([0.1]), 16000)
    await tick()
    async = false
    chain.push(new Float32Array([0.2]), 16000)
    assert.equal(out.length, 2)
  })

  it('passes a chunk on unfiltered when a filter fails', async () => {
    const broken: AudioFilter = {
      process: () => {
        throw new Error('broken')
      },
    }
    const rejecting: AudioFilter = {
      process: () => Promise.reject(new Error('rejected')),
    }
    const chain = new AudioFilterChain([broken, gain(2), rejecting])
    const out = collect(chain)
    const errors: unknown[] = []
    chain.on('Error', (error) => errors.push(error))
    chain.push(new Float32Array([0.25]), 16000)
    await tick()
    assert.deepEqual(out, [[0.5]])
    assert.equal(errors.length, 2)
  })

  it('emits nothing for a filter holding its samples back', () => {
    const holding: AudioFilter = { process: () => new Float32Array(0) }
    const chain = new AudioFilterChain([holding])
    const out = collect(chain)
    chain.push(new Float32Array([0.25]), 16000)
    assert.deepEqual(out, [])
  })

  it('drops queued chunks on reset, and resets the filters', async () => {
    let resets = 0
    const chain = new AudioFilterChain([
      { ...delayed(1, 10), reset: () => resets++ },
    ])
    const out = collect(chain)
    chain.push(new Float32Array([0.1]), 16000)
    chain.push(new Float32Array([0.2]), 16000)
    chain.reset()
    await tick(40)
    assert.deepEqual(out, [])
    assert.equal(resets, 1)
  })

  it('destroys the filters', () => {
    let destroyed = 0
    const chain = new AudioFilterChain([
      { ...gain(1), destroy: () => destroyed++ },
      gain(1),
    ])
    chain.destroy()
    assert.equal(destroyed, 1)
  })

  it('refuses something that is not a filter', () => {
    assert.throws(
      () => new AudioFilterChain([{} as AudioFilter]),
      /process\(frames, sampleRate\)/
    )
  })
})
