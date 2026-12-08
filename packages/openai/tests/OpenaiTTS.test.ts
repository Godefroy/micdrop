import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { OpenaiTTS } from '../src/index'

describe('OpenaiTTS.listVoices', () => {
  it('lists the Realtime API voices without a model, since gpt-realtime-2.1-mini is the default', async () => {
    const ids = (await OpenaiTTS.listVoices()).map((voice) => voice.id)
    assert.equal(ids[0], 'marin')
    assert.ok(ids.includes('cedar'))
    assert.ok(!ids.includes('fable'))
  })

  it('lists the speech endpoint voices for gpt-4o-mini-tts', async () => {
    const ids = (await OpenaiTTS.listVoices({ model: 'gpt-4o-mini-tts' })).map(
      (voice) => voice.id
    )
    assert.ok(ids.includes('fable'))
    assert.ok(!ids.includes('marin'))
  })
})
