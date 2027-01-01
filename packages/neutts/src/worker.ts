import type { ModelWorkerJob, ModelWorkerReply } from '@micdrop/server'
import koffi from 'koffi'
import { parentPort, workerData } from 'worker_threads'
import type {
  VoiceFile,
  WorkerData,
  WorkerRequest,
  WorkerResult,
} from './protocol'

/**
 * Runs the NeuTTS library off the main thread.
 *
 * A generation is one blocking call, which hands its audio over through a
 * callback. This thread hears no message meanwhile, so a cancel comes through
 * shared memory, read at each callback.
 */

// Flags of neutts_voice_create_ex, in the order of their bits
const VOICE_WARNINGS = [
  'under 3 seconds of speech, the voice is less like the speaker',
  'over 15 seconds of speech, every sentence is slower',
  'maybe a sound just before the first word or after the last one',
  'some word times may be off',
  'the transcript does not seem to be what the recording says',
  'steady noise, which the voice has too',
  'the sound quality of a phone call, which the voice has too',
  'a lot of echo, which the voice has too',
]
// The Neural Engine of a Mac brings nothing over its CPU here
const NEURAL_ENGINE_OFF = 2

const port = parentPort!
const data = workerData as WorkerData

function reply(
  message: ModelWorkerReply<undefined, WorkerResult, Float32Array>,
  transfer?: ArrayBuffer[]
) {
  port.postMessage(message, transfer ?? [])
}

function load() {
  const library = koffi.load(data.library)
  koffi.opaque('neutts_model')
  koffi.opaque('neutts_voice')
  koffi.struct('neutts_options', {
    n_threads: 'int',
    data_dir: 'const char *',
    neural_engine: 'int',
    telemetry: 'int',
    reserved: koffi.array('int', 4),
  })
  koffi.proto('int OnAudio(const float *samples, size_t count, void *user)')

  const lastError = library.func('const char *neutts_last_error()')
  const defaultOptions = library.func('neutts_options neutts_options_default()')
  const openModel = library.func(
    'int neutts_model_open(const char *backbone, const char *decoder, const neutts_options *options, _Out_ neutts_model **model)'
  )
  const openVoice = library.func(
    'int neutts_voice_open(neutts_model *model, const char *path, const char *transcript, const char *language, _Out_ neutts_voice **voice)'
  )
  const createVoice = library.func(
    'int neutts_voice_create_ex(neutts_model *model, const char *encoder, const float *samples, size_t count, int sample_rate, const char *transcript, const char *language, const char *out_path, _Out_ uint32_t *warnings)'
  )
  const synthesize = library.func(
    'int neutts_synthesize_stream(neutts_model *model, const neutts_voice *voice, const char *text, const char *language, uint64_t seed, OnAudio *on_audio, void *user, void *out_audio)'
  )

  function check(status: number) {
    if (status !== 0) throw new Error(lastError() || `status ${status}`)
  }

  const model: [unknown] = [null]
  check(
    openModel(
      data.backbone,
      data.decoder,
      {
        ...defaultOptions(),
        n_threads: data.threads ?? 0,
        data_dir: data.dataDir,
        neural_engine: NEURAL_ENGINE_OFF,
        // The library counts its use for Neuphonic unless told not to
        telemetry: 0,
      },
      model
    )
  )

  // Opened once each, they stay open as long as the model
  const voices = new Map<string, unknown>()
  function getVoice({ path, transcript, language }: VoiceFile): unknown {
    const key = JSON.stringify([path, transcript, language])
    if (!voices.has(key)) {
      const voice: [unknown] = [null]
      check(openVoice(model[0], path, transcript, language, voice))
      voices.set(key, voice[0])
    }
    return voices.get(key)
  }

  function handle({
    id,
    request,
    cancelled,
  }: ModelWorkerJob<WorkerRequest>): WorkerResult {
    if (request.type === 'createVoice') {
      const warnings: [number] = [0]
      check(
        createVoice(
          model[0],
          request.encoder,
          request.samples,
          request.samples.length,
          request.sampleRate,
          request.transcript,
          request.language,
          request.outPath,
          warnings
        )
      )
      return VOICE_WARNINGS.filter((_, bit) => warnings[0] & (1 << bit))
    }

    const { voice, text, language, seed } = request
    // Cancelled while it was waiting for its turn
    if (Atomics.load(cancelled, 0)) return []
    check(
      synthesize(
        model[0],
        getVoice(voice),
        text,
        language,
        seed,
        (pointer: unknown, count: number | bigint) => {
          if (Atomics.load(cancelled, 0)) return 0
          if (count) {
            // The library reuses its buffer once the callback returns
            const view = koffi.view(pointer, Number(count) * 4)
            const samples = new Float32Array(view.slice(0))
            reply({ type: 'progress', id, progress: samples }, [samples.buffer])
          }
          return 1
        },
        null,
        null
      )
    )
    return []
  }

  port.on('message', (job: ModelWorkerJob<WorkerRequest>) => {
    try {
      reply({ type: 'done', id: job.id, result: handle(job) })
    } catch (error) {
      reply({
        type: 'failed',
        id: job.id,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  })
}

try {
  load()
  reply({ type: 'ready', info: undefined })
} catch (error) {
  reply({
    type: 'loadFailed',
    message: error instanceof Error ? error.message : String(error),
  })
}
