import { createDownloadCache } from '@micdrop/core'

/** Where the model is fetched from, when the app does not provide it */
export const DEFAULT_SILERO_MODEL_URL =
  'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.30/dist/silero_vad_v5.onnx'

/**
 * Fetches the model, two megabytes for each address, once for as long as the
 * app or the process runs
 */
export const fetchSileroModel = createDownloadCache(
  async (url): Promise<ArrayBuffer> => {
    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(
        `Could not load the Silero model from ${url} (${response.status})`
      )
    }
    return response.arrayBuffer()
  }
)
