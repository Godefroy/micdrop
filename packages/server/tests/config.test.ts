import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { VolumeVAD } from '@micdrop/core'
import { resolveConfig } from '../src/config'
import { MockAgent, MockSTT } from '../src/index'
import { FakeTurnDetector } from '../../core/tests/fakes'

describe('resolveConfig', () => {
  it('reads the grouped options', () => {
    const vad = new VolumeVAD()
    const detector = new FakeTurnDetector()
    const resolved = resolveConfig({
      stt: new MockSTT(),
      agent: new MockAgent(),
      firstMessage: { generate: true },
      turns: { vad, detector, maxWait: 2000 },
    })
    assert.equal(resolved.firstMessage, undefined)
    assert.equal(resolved.generateFirstMessage, true)
    assert.equal(resolved.vad, vad)
    assert.equal(resolved.turnDetector, detector)
    assert.equal(resolved.turnMaxWait, 2000)
  })

  it('still reads the deprecated flat options', () => {
    const vad = new VolumeVAD()
    const resolved = resolveConfig({
      stt: new MockSTT(),
      generateFirstMessage: true,
      vad,
      turnMaxWait: 1000,
      classifierOptions: { history: 3 },
    })
    assert.equal(resolved.generateFirstMessage, true)
    assert.equal(resolved.vad, vad)
    assert.equal(resolved.turnMaxWait, 1000)
    assert.deepEqual(resolved.classifierOptions, { history: 3 })
  })

  it('waits 4000 ms for the rest of a sentence by default', () => {
    assert.equal(resolveConfig({ stt: new MockSTT() }).turnMaxWait, 4000)
  })
})
