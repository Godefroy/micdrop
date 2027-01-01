import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { describe, it } from 'node:test'
import { STT } from '@micdrop/server'
import { VolumeVAD } from '@micdrop/core'
import {
  audioDuration,
  AudioTestCall,
  decodeWav,
  encodeWav,
  expectAnswer,
  readWav,
  ScriptedAgent,
  silence,
  TextTTS,
  tone,
} from '../src'

/** Transcribes how long each turn of speech lasted, in tenths of a second */
class DurationSTT extends STT {
  transcribe(stream: Readable) {
    let bytes = 0
    stream.on('data', (chunk: Buffer) => (bytes += chunk.length))
    stream.on('end', () => {
      const tenths = Math.round(bytes / 3200)
      this.emit('Transcript', bytes > 0 ? `${tenths} tenths of speech` : '')
    })
  }
}

describe('WAV files', () => {
  it('writes and reads PCM16, brought to mono at 16 kHz', () => {
    const pcm = tone(500)
    const wav = encodeWav(pcm, 16000)
    assert.deepEqual(readWav(wav), pcm)

    const decoded = decodeWav(encodeWav(pcm, 8000))
    assert.equal(decoded.sampleRate, 8000)
    const upsampled = readWav(encodeWav(pcm, 8000))
    assert.ok(
      Math.abs(audioDuration(upsampled) - 1000) < 5,
      'twice as long at 16 kHz'
    )
  })

  it('mixes the channels of a stereo file down', () => {
    const stereo = Buffer.alloc(8)
    stereo.writeInt16LE(1000, 0)
    stereo.writeInt16LE(3000, 2)
    stereo.writeInt16LE(-1000, 4)
    stereo.writeInt16LE(-3000, 6)
    const header = encodeWav(Buffer.alloc(0), 16000).subarray(0, 44)
    header.writeUInt16LE(2, 22)
    header.writeUInt32LE(8, 40)
    const mono = readWav(Buffer.concat([header, stereo]))
    assert.deepEqual([mono.readInt16LE(0), mono.readInt16LE(2)], [2000, -2000])
  })

  it('reads a file from its path', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'micdrop-')), 'tone.wav')
    encodeWav(tone(100), 16000, path)
    assert.equal(audioDuration(readWav(path)), 100)
  })

  it('refuses a format it cannot read', () => {
    const wav = encodeWav(tone(10))
    wav.writeUInt16LE(8, 34)
    assert.throws(() => decodeWav(wav), /not supported/)
    assert.throws(() => decodeWav(Buffer.from('nope')), /Not a WAV/)
  })
})

describe('AudioTestCall', () => {
  it('plays each turn between StartSpeaking and StopSpeaking, in manual mode', async () => {
    const call = await AudioTestCall.start(
      {
        stt: new DurationSTT(),
        agent: new ScriptedAgent(['Got it.']),
        tts: new TextTTS(),
      },
      { turns: 'manual' }
    )
    const start = Date.now()
    const turn = await call.say(tone(400))
    assert.ok(Date.now() - start >= 380, 'the audio is played in real time')
    assert.deepEqual(turn.userMessages, ['4 tenths of speech'])
    expectAnswer(turn, 'got it')
    await call.end()
  })

  it('streams the line to a server that finds the turns itself', async () => {
    const call = await AudioTestCall.start({
      stt: new DurationSTT(),
      agent: new ScriptedAgent(['I heard you.']),
      tts: new TextTTS(),
      turns: { vad: new VolumeVAD() },
    })
    assert.equal(call.mode, 'server')
    assert.ok(call.transport.hangsUp, 'a phone line hangs up on its own')
    await call.silence(300)
    const turn = await call.say(tone(1000))
    assert.equal(turn.userMessages.length, 1)
    assert.match(turn.userMessages[0], /tenths of speech/)
    expectAnswer(turn, 'heard you')
    const types = call.timeline.map((event) => event.type)
    assert.deepEqual(
      types.filter((type) => type.startsWith('turn')),
      ['turn-start', 'turn-stop']
    )
    assert.ok(types.indexOf('play-start') < types.indexOf('turn-start'))
    await call.end()
  })

  it('runs a VAD on the far end, as the Micdrop clients do', async () => {
    const call = await AudioTestCall.start({
      stt: new DurationSTT(),
      agent: new ScriptedAgent(['Client turn.']),
      tts: new TextTTS(),
    })
    assert.equal(call.mode, 'client')
    await call.silence(200)
    const turn = await call.say(tone(1000))
    assert.match(turn.userMessages[0], /tenths of speech/)
    expectAnswer(turn, 'client turn')
    assert.ok(call.transport.audio.length > 0)
    await call.end()
  })

  it('cuts the assistant short when the user speaks over it', async () => {
    const agent = new ScriptedAgent([
      'This is a long answer that keeps going for quite a while, word after word.',
      'Okay.',
    ])
    const call = await AudioTestCall.start(
      // 300 ms of voice per word: the answer plays for seconds
      {
        stt: new DurationSTT(),
        agent,
        tts: new TextTTS({ wordDuration: 300 }),
      },
      { turns: 'manual' }
    )
    const answered = call.say(tone(300))
    await call.waitForAssistantSpeech()
    assert.ok(call.isAssistantSpeaking)
    const bargeIn = call.elapsed + 500
    await call.say(tone(300), { at: bargeIn })
    const first = await answered

    assert.ok(first.interrupted, 'the first answer was cut short')
    const [speech] = call.assistantSpeech
    assert.ok(speech.interrupted)
    assert.ok(
      Math.abs(speech.end - bargeIn) < 100,
      `the voice stopped at ${speech.end} ms, the user spoke at ${bargeIn} ms`
    )
    assert.match(call.formatTimeline(), /clear/)
    await call.end()
  })

  it('needs a VAD in the config for server turns', async () => {
    await assert.rejects(
      AudioTestCall.start({ stt: new DurationSTT() }, { turns: 'server' }),
      /turns\.vad/
    )
  })

  it('waits for the scheduled time before playing', async () => {
    const call = await AudioTestCall.start(
      { stt: new DurationSTT(), agent: new ScriptedAgent() },
      { turns: 'manual' }
    )
    const played = await call.play(silence(100), { at: 300 })
    assert.ok(played.start >= 290, `started at ${played.start} ms`)
    await call.end()
  })
})
