import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeStartSpeaking, encodeStartSpeaking } from '../src/protocol'

describe('the WebRTC data channel', () => {
  it('carries the start of a turn with the audio before it', () => {
    assert.equal(encodeStartSpeaking(640.4), 'StartSpeaking 640')
    assert.equal(decodeStartSpeaking('StartSpeaking 640'), 640)
  })

  it('reads a start of turn without preroll as the WebSocket writes it', () => {
    assert.equal(encodeStartSpeaking(), 'StartSpeaking')
    assert.equal(decodeStartSpeaking('StartSpeaking'), 0)
  })

  it('leaves the other messages alone', () => {
    assert.equal(decodeStartSpeaking('StopSpeaking'), undefined)
    assert.equal(decodeStartSpeaking('StartSpeaking soon'), undefined)
  })
})
