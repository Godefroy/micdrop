import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AudioFilter } from '@micdrop/core'
import { MicdropServer, pcm16ToFloat32 } from '../src/index'
import { CountingSTT, FakeTransport, sine, waitFor } from './helpers'

/** Halves the audio, and counts what it saw */
class HalvingFilter implements AudioFilter {
  public samples = 0
  public destroyed = false

  process(frames: Float32Array, sampleRate: number) {
    assert.equal(sampleRate, 16000)
    this.samples += frames.length
    return frames.map((sample) => sample / 2)
  }

  destroy() {
    this.destroyed = true
  }
}

function peak(chunks: Buffer[]): number {
  let max = 0
  for (const chunk of chunks) {
    for (const sample of pcm16ToFloat32(chunk))
      max = Math.max(max, Math.abs(sample))
  }
  return max
}

describe('MicdropServer audioFilters', () => {
  it('filters the user audio before the turns, the STT and UserAudio', async () => {
    const transport = new FakeTransport()
    const filter = new HalvingFilter()
    const stt = new CountingSTT()
    const server = new MicdropServer(transport, {
      stt,
      audioFilters: [filter],
    })
    const userAudio: Buffer[] = []
    server.on('UserAudio', (chunk) => userAudio.push(chunk))

    transport.command('StartSpeaking')
    transport.pushAudio(sine(0.1, { amplitude: 0.4 }))
    transport.command('StopSpeaking')
    await waitFor(() => stt.bytes.length === 1, 'the transcript')

    assert.equal(filter.samples, 1600)
    assert.equal(stt.bytes[0], 3200)
    assert.ok(Math.abs(peak(userAudio) - 0.2) < 0.01)

    transport.close()
    assert.ok(filter.destroyed)
  })

  it('keeps a sample split between two chunks', async () => {
    const transport = new FakeTransport()
    const filter = new HalvingFilter()
    new MicdropServer(transport, {
      stt: new CountingSTT(),
      audioFilters: [filter],
    })
    transport.emit('Audio', Buffer.alloc(3))
    transport.emit('Audio', Buffer.alloc(3))
    assert.equal(filter.samples, 3)
    transport.close()
  })

  it('leaves the audio alone without filters', async () => {
    const transport = new FakeTransport()
    const stt = new CountingSTT()
    const server = new MicdropServer(transport, { stt })
    const userAudio: Buffer[] = []
    server.on('UserAudio', (chunk) => userAudio.push(chunk))
    transport.command('StartSpeaking')
    transport.pushAudio(sine(0.1, { amplitude: 0.4 }))
    transport.command('StopSpeaking')
    await waitFor(() => stt.bytes.length === 1, 'the transcript')
    assert.ok(Math.abs(peak(userAudio) - 0.4) < 0.01)
    transport.close()
  })
})
