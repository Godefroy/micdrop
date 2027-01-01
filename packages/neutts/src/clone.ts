import { decodeWav, mixToMono } from '@micdrop/server'
import { createHash, randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, readFile, rename, rm } from 'fs/promises'
import { join } from 'path'
import { loadModelFiles, ModelSource, VOICE_ENCODER } from './hub'
import type { NeuTTSLanguage, VoiceFile } from './protocol'
import { getCacheDir } from './runtime'
import type { Synthesizer } from './synthesizer'

/** A recording to clone, or the voice file made from one. */
export interface NeuTTSVoiceSample {
  /**
   * Path to a wav file of one person speaking, 5 to 8 seconds being the best
   * length and 20 the most, or to a `.mtv` voice file.
   */
  path: string
  /** Every word the recording says. */
  transcript: string
  /** Language of the recording, the `language` option by default. */
  language?: string
}

/**
 * Makes the voice of a recording, or finds it in the cache when the same
 * recording was cloned before. Nothing leaves the machine.
 */
export async function cloneVoice(
  synthesizer: Synthesizer,
  path: string,
  transcript: string,
  language: NeuTTSLanguage,
  model: ModelSource
): Promise<{ voice: VoiceFile; warnings: string[] }> {
  const file = await readFile(path)
  const hash = createHash('sha256')
    .update(JSON.stringify([transcript, language]))
    .update(file)
    .digest('hex')
  const dir = join(getCacheDir(), 'voices')
  const voice = { path: join(dir, `${hash}.mtv`), transcript, language }
  if (existsSync(voice.path)) return { voice, warnings: [] }

  const { samples, channels, sampleRate } = decodeWav(file)
  const modelDir = await loadModelFiles([VOICE_ENCODER], model)
  await mkdir(dir, { recursive: true })
  // Written aside then moved, so a voice in the cache is always whole
  const temporary = join(dir, `${hash}.${randomUUID()}.mtv`)
  try {
    const warnings = await synthesizer.createVoice({
      encoder: join(modelDir, VOICE_ENCODER),
      samples: mixToMono(samples, channels),
      sampleRate,
      transcript,
      language,
      outPath: temporary,
    })
    await rename(temporary, voice.path)
    return { voice, warnings }
  } finally {
    await rm(temporary, { force: true })
  }
}
