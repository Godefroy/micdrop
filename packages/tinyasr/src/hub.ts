import { downloadFileToCacheDir } from '@huggingface/hub'
import { SharedInstances } from '@micdrop/server'
import type { TinyAsrModelName } from './models'

/**
 * TinyASR models downloaded from the Hugging Face Hub.
 *
 * Files land in the cache the Hugging Face libraries share
 * (`~/.cache/huggingface/hub`, or `HF_HUB_CACHE`) and are read from it
 * afterwards, with no request to the Hub.
 *
 * The revision is pinned: the model files carry a format version, and the
 * WebAssembly builds shipped in this package read the ones of this commit.
 */
export const MODELS_REPO = 'TelegramMessenger/TinyASR'
export const MODELS_REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'

/** Silero VAD, which the library needs to find the speech in the audio. */
const VAD_FILE = 'models/silero_vad.onnx.gz'

export interface ModelFiles {
  /** The recognizer, gzipped. */
  model: string
  /** Silero VAD, gzipped. */
  vad: string
}

// Every model needs the same Silero VAD file: two models loading at once
// wait for one download of it, where two would write the same file
const vadDownloads = new SharedInstances<string>()

/** Downloads a model and returns the paths of its files in the cache. */
export async function downloadModel(
  name: TinyAsrModelName,
  cacheDir?: string
): Promise<ModelFiles> {
  const download = (path: string) =>
    downloadFileToCacheDir({
      repo: MODELS_REPO,
      path,
      revision: MODELS_REVISION,
      cacheDir,
    })
  const [model, vad] = await Promise.all([
    download(`models/${name}.tzf.gz`),
    vadDownloads.load([cacheDir ?? null], () => download(VAD_FILE)),
  ])
  return { model, vad }
}
