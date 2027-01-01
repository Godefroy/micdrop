import { downloadFileToCacheDir } from '@huggingface/hub'
import { existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join } from 'path'

/**
 * The files of NeuTTS Mini 1, downloaded from its gated Hugging Face repo.
 *
 * They land in the cache the Hugging Face libraries share
 * (`~/.cache/huggingface/hub`, or `HF_HUB_CACHE`).
 */

const REPO = 'neuphonic/neutts-mini-1'
// The commit the runtime was released with. Pinned, so the files already in
// the cache load without asking the Hub.
const REVISION = '0d00c58515ae2063ef41a9781a64005a0bab6ed0'

export const BACKBONE = 'neutts-backbone-q8_0.gguf'
export const DECODER = 'neutts-decoder-q8_0.gguf'
/** Needed to clone a voice only. */
export const VOICE_ENCODER = 'neutts-voice-encoder-q8_0.gguf'
/** Turns Japanese writing into sounds, needed for Japanese only. */
export const JAPANESE_DICTIONARY = [
  'japanese/COPYING',
  'japanese/char.bin',
  'japanese/left-id.def',
  'japanese/matrix.bin',
  'japanese/pos-id.def',
  'japanese/rewrite.def',
  'japanese/right-id.def',
  'japanese/sys.dic',
  'japanese/unk.dic',
]

export interface ModelSource {
  /** Folder holding the files already, nothing is downloaded then. */
  modelDir?: string
  /** Hugging Face token of an account that accepted the terms. */
  accessToken?: string
  /** Hugging Face cache folder. */
  cacheDir?: string
}

/**
 * The Hugging Face token: `HF_TOKEN`, else the one `hf auth login` saved, as
 * the Python libraries look it up.
 */
export function getHubToken(): string | undefined {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN
  const home = process.env.HF_HOME ?? join(homedir(), '.cache', 'huggingface')
  try {
    return readFileSync(join(home, 'token'), 'utf-8').trim() || undefined
  } catch {
    return undefined
  }
}

/** Downloads files of the model and returns the folder holding them. */
export async function loadModelFiles(
  files: string[],
  source: ModelSource
): Promise<string> {
  const { modelDir } = source
  if (modelDir) {
    const missing = files.filter((file) => !existsSync(join(modelDir, file)))
    if (missing.length) {
      throw new Error(
        `NeuTTS model files missing in "${modelDir}": ${missing.join(', ')}`
      )
    }
    return modelDir
  }

  let dir = ''
  for (const path of files) {
    const file = await downloadFile(path, source)
    // Every file but the dictionary sits at the root of the repo
    if (!path.includes('/')) dir = dirname(file)
  }
  return dir
}

async function downloadFile(
  path: string,
  source: ModelSource
): Promise<string> {
  try {
    return await downloadFileToCacheDir({
      repo: REPO,
      path,
      revision: REVISION,
      cacheDir: source.cacheDir,
      accessToken: source.accessToken,
    })
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (status !== 401 && status !== 403) throw error
    throw new Error(
      `NeuTTS Mini 1 is gated: accept its terms on https://huggingface.co/${REPO}, ` +
        'then set HF_TOKEN or the hfToken option to a token of that account'
    )
  }
}
