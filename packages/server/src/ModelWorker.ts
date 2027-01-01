import type { TransferListItem, Worker } from 'worker_threads'
import { getDefaultLogger } from './Logger'

/**
 * What the worker receives for each job, in the order they were asked for.
 */
export interface ModelWorkerJob<Request> {
  id: number
  request: Request
  /**
   * One number shared with the main thread, 1 once the job is cancelled. Read
   * it with `Atomics.load(cancelled, 0)`, even in the middle of a call that
   * never gives the thread back.
   */
  cancelled: Int32Array
}

/** What the worker answers: `ready` or `loadFailed` once, then its jobs. */
export type ModelWorkerReply<Info, Result, Progress = never> =
  | { type: 'ready'; info: Info }
  | { type: 'loadFailed'; message: string }
  | { type: 'progress'; id: number; progress: Progress }
  | { type: 'done'; id: number; result: Result }
  | { type: 'failed'; id: number; message: string }

export interface ModelWorkerOptions {
  /** Name of the model, for the errors and the logs. */
  name: string
  component: 'stt' | 'tts'
  /** Called once when the worker dies after it was loaded. */
  onDeath?: () => void
}

export interface RunOptions<Progress> {
  signal?: AbortSignal
  /** Returns false to cancel the job. Silent once the job is cancelled. */
  onProgress?: (progress: Progress) => boolean | void
  /** Buffers handed over to the worker instead of being copied. */
  transfer?: TransferListItem[]
}

interface PendingJob<Result, Progress> {
  onProgress: (progress: Progress) => void
  resolve: (result: Result) => void
  reject: (error: Error) => void
}

/**
 * The main thread side of a local model running on a worker thread.
 *
 * It matches the replies with the jobs, cancels them, and rejects every
 * pending one when the worker crashes instead of leaving it waiting forever.
 * The worker keeps the process up while it loads or has a job, not when idle.
 */
export class ModelWorker<Info, Request, Result, Progress = never> {
  private counter = 0
  private jobs = new Map<number, PendingJob<Result, Progress>>()
  // Set once the worker crashed or exited, every later job is rejected with it
  private death?: Error

  private constructor(
    private readonly worker: Worker,
    /** What the worker said of the model once loaded. */
    readonly info: Info,
    private readonly options: ModelWorkerOptions
  ) {
    worker.on('message', (reply) => this.handleReply(reply))
    worker.on('error', (error) =>
      this.die(error instanceof Error ? error : new Error(String(error)))
    )
    worker.on('exit', (code) =>
      this.die(new Error(`${options.name} worker exited with code ${code}`))
    )
    // Done once the listeners are on, since adding one refs the worker again
    worker.unref()
  }

  /** Waits for a worker just created to say its model is loaded. */
  static load<Info, Request, Result, Progress = never>(
    worker: Worker,
    options: ModelWorkerOptions
  ): Promise<ModelWorker<Info, Request, Result, Progress>> {
    const { name } = options
    return new Promise((resolve, reject) => {
      // These listeners go away once settled, the instance puts its own on
      const settle = () => {
        worker.off('message', handleMessage)
        worker.off('error', handleError)
        worker.off('exit', handleExit)
      }
      const handleMessage = (
        reply: ModelWorkerReply<Info, Result, Progress>
      ) => {
        if (reply.type === 'ready') {
          settle()
          resolve(new ModelWorker(worker, reply.info, options))
        } else if (reply.type === 'loadFailed') {
          settle()
          worker.terminate().catch(() => {})
          reject(new Error(`${name} failed to load: ${reply.message}`))
        }
      }
      const handleError = (error: Error) => {
        settle()
        reject(error)
      }
      const handleExit = (code: number) => {
        settle()
        reject(
          new Error(`${name} worker exited with code ${code} while loading`)
        )
      }
      worker.on('message', handleMessage)
      worker.on('error', handleError)
      worker.on('exit', handleExit)
    })
  }

  /**
   * Runs one job. A cancelled job still waits for the worker to answer, and
   * resolves with what it answers.
   */
  async run(
    request: Request,
    options: RunOptions<Progress> = {}
  ): Promise<Result> {
    if (this.death) throw this.death
    const { signal, onProgress, transfer } = options
    const id = ++this.counter
    const cancelled = new Int32Array(new SharedArrayBuffer(4))
    const cancel = () => {
      Atomics.store(cancelled, 0, 1)
    }
    if (signal?.aborted) cancel()
    signal?.addEventListener('abort', cancel, { once: true })

    try {
      return await new Promise<Result>((resolve, reject) => {
        const job: ModelWorkerJob<Request> = { id, request, cancelled }
        this.worker.postMessage(job, transfer)
        this.jobs.set(id, {
          onProgress: (progress) => {
            // Already on its way when the cancel was asked for
            if (Atomics.load(cancelled, 0)) return
            if (onProgress?.(progress) === false) cancel()
          },
          resolve,
          reject,
        })
        // A script waiting for the result must not exit before it comes
        this.worker.ref()
      })
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }

  private handleReply(reply: ModelWorkerReply<Info, Result, Progress>) {
    if (!('id' in reply)) return
    const job = this.jobs.get(reply.id)
    if (!job) return
    if (reply.type === 'progress') {
      job.onProgress(reply.progress)
      return
    }
    this.jobs.delete(reply.id)
    if (!this.jobs.size) this.worker.unref()
    if (reply.type === 'failed') job.reject(new Error(reply.message))
    else job.resolve(reply.result)
  }

  private die(error: Error) {
    // An error event is followed by an exit event, only the first one counts
    if (this.death) return
    this.death = error
    const { name, component, onDeath } = this.options
    // Shared by every call, so it logs outside of any of them
    getDefaultLogger()
      .child({ component, provider: name })
      .error('Worker died', { error })

    const jobs = [...this.jobs.values()]
    this.jobs.clear()
    for (const job of jobs) job.reject(error)
    this.worker.terminate().catch(() => {})
    onDeath?.()
  }
}
