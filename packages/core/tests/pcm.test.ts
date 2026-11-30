import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  concatFloat32,
  floatToPcm16,
  pcm16ToArrayBuffer,
  pcm16ToFloat,
} from '../src/pcm'
import { sine } from './fakes'

describe('floatToPcm16', () => {
  it('maps the full scale to the full range', () => {
    const pcm = floatToPcm16(new Float32Array([-1, 0, 1]))
    assert.deepEqual(Array.from(pcm), [-32768, 0, 32767])
  })

  it('clips whatever goes beyond the full scale', () => {
    const pcm = floatToPcm16(new Float32Array([-2, 2]))
    assert.deepEqual(Array.from(pcm), [-32768, 32767])
  })

  it('survives a round trip', () => {
    const input = sine(0.01)
    const output = pcm16ToFloat(floatToPcm16(input))
    for (let i = 0; i < input.length; i++) {
      assert.ok(Math.abs(input[i] - output[i]) < 1e-4)
    }
  })
})

describe('concatFloat32', () => {
  it('returns the only chunk untouched', () => {
    const chunk = new Float32Array([1, 2])
    assert.equal(concatFloat32([chunk]), chunk)
  })

  it('joins the chunks in order', () => {
    const output = concatFloat32([
      new Float32Array([1, 2]),
      new Float32Array([3]),
      new Float32Array([4, 5]),
    ])
    assert.deepEqual(Array.from(output), [1, 2, 3, 4, 5])
  })
})

describe('pcm16ToArrayBuffer', () => {
  it('sends only the samples of a view, not the whole buffer', () => {
    const full = new Int16Array([1, 2, 3, 4, 5, 6])
    const view = full.subarray(2, 4)
    const buffer = pcm16ToArrayBuffer(view)
    assert.equal(buffer.byteLength, 4)
    assert.deepEqual(Array.from(new Int16Array(buffer)), [3, 4])
  })
})
