import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { ModelWorker } from '../src/ModelWorker'

type Request =
  { type: 'count'; to: number } | { type: 'fail' } | { type: 'crash' }

// Counts without giving its thread back, as a native library does
const SCRIPT = `
const { parentPort } = require('worker_threads')
parentPort.on('message', ({ id, request, cancelled }) => {
  if (request.type === 'crash') process.exit(3)
  if (request.type === 'fail') {
    return parentPort.postMessage({ type: 'failed', id, message: 'no' })
  }
  let count = 0
  while (count < request.to && !Atomics.load(cancelled, 0)) {
    parentPort.postMessage({ type: 'progress', id, progress: ++count })
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
  }
  parentPort.postMessage({ type: 'done', id, result: count })
})
parentPort.postMessage({ type: 'ready', info: 'counter' })
`

function load(script = SCRIPT, onDeath?: () => void) {
  return ModelWorker.load<string, Request, number, number>(
    new Worker(script, { eval: true }),
    { name: 'Counter', component: 'tts', onDeath }
  )
}

describe('ModelWorker', () => {
  it('runs jobs in order, each with its own progress', async () => {
    const worker = await load()
    assert.equal(worker.info, 'counter')
    const seen: string[] = []
    const count = (name: string) =>
      worker.run(
        { type: 'count', to: 2 },
        { onProgress: (n) => void seen.push(`${name}${n}`) }
      )
    assert.deepEqual(await Promise.all([count('a'), count('b')]), [2, 2])
    assert.deepEqual(seen, ['a1', 'a2', 'b1', 'b2'])
  })

  it('cancels a job that holds its thread, with no late progress', async () => {
    const worker = await load()
    const controller = new AbortController()
    const seen: number[] = []
    const result = await worker.run(
      { type: 'count', to: 1000 },
      {
        signal: controller.signal,
        onProgress: (n) => {
          seen.push(n)
          if (n === 3) controller.abort()
        },
      }
    )
    assert.ok(result < 1000)
    assert.deepEqual(seen, [1, 2, 3])

    const stopped = await worker.run(
      { type: 'count', to: 1000 },
      { onProgress: () => false }
    )
    assert.ok(stopped < 1000)
  })

  it('rejects a failed job and goes on', async () => {
    const worker = await load()
    await assert.rejects(worker.run({ type: 'fail' }), /^Error: no$/)
    assert.equal(await worker.run({ type: 'count', to: 1 }), 1)
  })

  it('rejects every job once the worker is dead', async () => {
    let deaths = 0
    const worker = await load(SCRIPT, () => deaths++)
    const crash = worker.run({ type: 'crash' })
    const waiting = worker.run({ type: 'count', to: 1 })
    await assert.rejects(crash, /Counter worker exited with code 3/)
    await assert.rejects(waiting, /exited with code 3/)
    await assert.rejects(worker.run({ type: 'count', to: 1 }), /exited/)
    assert.equal(deaths, 1)
  })

  it('rejects when the model does not load', async () => {
    await assert.rejects(
      load(
        `require('worker_threads').parentPort.postMessage({ type: 'loadFailed', message: 'no file' })`
      ),
      /Counter failed to load: no file/
    )
    await assert.rejects(load('process.exit(4)'), /code 4 while loading/)
    await assert.rejects(load(`throw new Error('broken')`), /broken/)
  })

  it('keeps a script up until its job is done, and no longer', async () => {
    const script = `
      const { Worker } = require('node:worker_threads')
      const { ModelWorker } = require(${JSON.stringify(join(__dirname, '../src/ModelWorker.ts'))})
      ModelWorker.load(new Worker(${JSON.stringify(SCRIPT)}, { eval: true }), {
        name: 'Counter',
        component: 'tts',
      })
        .then((worker) => worker.run({ type: 'count', to: 20 }))
        .then((count) => console.log('counted', count))
    `
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', '--input-type=commonjs', '-e', script],
      { cwd: join(__dirname, '..'), timeout: 20000 }
    )
    assert.equal(stdout.trim(), 'counted 20')
  })
})
