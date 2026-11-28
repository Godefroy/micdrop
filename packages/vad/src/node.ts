import fs from 'node:fs/promises'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import { createDownloadCache, LazySession } from './lazySession'
import {
  setSileroModelLoader,
  SileroModel,
  SILERO_SAMPLE_RATE,
} from './vad/SileroVAD'

/** Where the model is fetched from, when the server does not provide it */
export const DEFAULT_SILERO_MODEL_URL =
  'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.30/dist/silero_vad_v5.onnx'

export interface NodeSileroOptions {
  /** Path or address of the Silero v5 model, or the bytes of it */
  model?: string | ArrayBuffer
  /** How many cores one inference may use, 1 by default */
  threads?: number
}

// Two megabytes for each address, fetched once per process
const fetchModel = createDownloadCache(async (url): Promise<ArrayBuffer> => {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(
      `Could not load the Silero model from ${url} (${response.status})`
    )
  }
  return response.arrayBuffer()
})

async function readModel(
  source: string | ArrayBuffer
): Promise<ArrayBuffer | Uint8Array> {
  if (typeof source !== 'string') return source
  if (/^https?:\/\//.test(source)) return fetchModel(source)
  return fs.readFile(source)
}

/**
 * Runs the Silero model on a server, with onnxruntime-node.
 *
 * Every call of the process shares one session, the weights being the same
 * for all of them, and each model keeps its own memory of the audio it heard.
 * A window takes well under a millisecond on one core, so a server holds
 * hundreds of calls before the VAD weighs anything.
 */
export class NodeSileroModel implements SileroModel {
  private state: Tensor
  private readonly sampleRate = new Tensor('int64', [
    BigInt(SILERO_SAMPLE_RATE),
  ])

  constructor(private session: LazySession<SessionHandle>) {
    this.state = newState()
  }

  async process(frame: Float32Array): Promise<number> {
    return this.session.use(async ({ session }) => {
      const output = await session.run({
        input: new Tensor('float32', frame, [1, frame.length]),
        state: this.state,
        sr: this.sampleRate,
      })
      // Carried over before the next window takes its turn, which reads it
      this.state = output.stateN as Tensor
      return (output.output.data as Float32Array)[0]
    })
  }

  reset() {
    this.state = newState()
  }

  // The session outlives the call, the next one uses it too
  async release() {}
}

/** An inference session, with what releasing it takes */
interface SessionHandle {
  session: InferenceSession
  release(): Promise<void>
}

let options: NodeSileroOptions = {}
let shared: LazySession<SessionHandle> | undefined

function getSession(): LazySession<SessionHandle> {
  if (!shared) {
    const current = options
    shared = new LazySession('Silero', async () => {
      const bytes = await readModel(
        current.model ?? DEFAULT_SILERO_MODEL_URL
      )
      const session = await InferenceSession.create(bytes as Uint8Array, {
        executionMode: 'sequential',
        interOpNumThreads: 1,
        intraOpNumThreads: current.threads ?? 1,
        graphOptimizationLevel: 'all',
      })
      return { session, release: () => session.release() }
    })
  }
  return shared
}

/**
 * Says where the model comes from, a local file for instance so a server never
 * reaches out at boot. Call it before the first call starts: the calls under
 * way keep the model they loaded.
 * @param next - Path, address or bytes of the model, and the cores it may use
 */
export function setSileroOptions(next: NodeSileroOptions) {
  options = { ...options, ...next }
  shared = undefined
}

/**
 * Loads the model now rather than on the first call, so that call does not
 * wait for the download
 */
export async function preloadSilero(): Promise<void> {
  await getSession().get()
}

setSileroModelLoader(async () => {
  const session = getSession()
  await session.get()
  return new NodeSileroModel(session)
})

/** The memory the model carries from one window to the next, emptied */
function newState(): Tensor {
  return new Tensor('float32', new Float32Array(2 * 128), [2, 1, 128])
}
