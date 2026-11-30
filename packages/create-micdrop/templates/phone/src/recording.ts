// Saves each call: one WAV file per message, and the transcript.
// Swap the writes for an upload to your storage to keep them elsewhere.
// https://micdrop.dev/docs/server/recording-audio

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AudioMessage, MicdropRecorder, MicdropServer } from '@micdrop/server'
import { TelephonyTransport } from '@micdrop/telephony'

const RECORDINGS_DIR = process.env.RECORDINGS_DIR

export function recordCall(
  server: MicdropServer,
  transport: TelephonyTransport
) {
  if (!RECORDINGS_DIR) return
  const callId = transport.call.callId ?? `call-${Date.now()}`
  const dir = path.join(RECORDINGS_DIR, callId)
  const recorder = new MicdropRecorder(server)

  recorder.on('Complete', async (messages: AudioMessage[]) => {
    try {
      await mkdir(dir, { recursive: true })
      for (const [index, message] of messages.entries()) {
        const name = `${String(index).padStart(3, '0')}-${message.role}.wav`
        await writeFile(
          path.join(dir, name),
          toWav(message.buffer, message.sampleRate)
        )
      }
      const transcript = {
        call: transport.call,
        messages: messages.map(({ role, content }) => ({ role, content })),
      }
      await writeFile(
        path.join(dir, 'transcript.json'),
        JSON.stringify(transcript, null, 2)
      )
      console.log(`Call saved in ${dir}`)
    } catch (error) {
      console.error('Saving the call failed:', error)
    } finally {
      recorder.destroy()
    }
  })
}

/** Wraps PCM 16 bits mono in a WAV header */
function toWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16) // Size of the format chunk
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // Mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28) // Bytes per second
  header.writeUInt16LE(2, 32) // Bytes per sample
  header.writeUInt16LE(16, 34) // Bits per sample
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}
