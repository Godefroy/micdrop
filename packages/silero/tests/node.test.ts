import assert from 'node:assert/strict'
import { join } from 'node:path'
import { before, describe, it } from 'node:test'
import { preloadSilero, setSileroOptions } from '../src/node'

// The real model, shipped in the repo for the Vite plugin of @micdrop/web
const MODEL = join(__dirname, '..', '..', 'web', 'assets', 'silero_vad_v5.onnx')
const WINDOW = 512 // samples at 16 kHz

describe('Silero on Node', () => {
  before(async () => {
    setSileroOptions({ model: MODEL })
    await preloadSilero()
  })

  it('registers its loader for every SileroVAD of the process', () => {
    assert.equal(typeof (globalThis as any).micdropSileroLoader, 'function')
  })

  it('scores silence low and a voiced sound higher', async () => {
    const model = await (globalThis as any).micdropSileroLoader()
    const silence = await model.process(new Float32Array(WINDOW))
    model.reset()

    // A vowel-like buzz: a 140 Hz fundamental and its harmonics
    let voiced = 0
    for (let window = 0; window < 20; window++) {
      const frame = new Float32Array(WINDOW)
      for (let i = 0; i < WINDOW; i++) {
        const t = (window * WINDOW + i) / 16000
        for (let h = 1; h <= 10; h++) {
          frame[i] += (0.3 / h) * Math.sin(2 * Math.PI * 140 * h * t)
        }
      }
      voiced = Math.max(voiced, await model.process(frame))
    }

    assert.ok(silence < 0.1, `silence scored ${silence}`)
    assert.ok(voiced > silence, `voice ${voiced}, silence ${silence}`)
    await model.release()
  })
})
