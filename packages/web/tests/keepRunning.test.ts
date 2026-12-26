import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { Mic, MicDriver } from '@micdrop/client'
import { keepRunning, resumeContext } from '../src/audio/keepRunning'

class FakeMic extends MicDriver {
  isStarted = false
  deviceId = undefined
  async start() {
    this.isStarted = true
  }
  async stop() {
    this.isStarted = false
  }
  async getDevices() {
    return []
  }
}

/** An audio context the browser can stop, or refuse to resume */
class FakeContext extends EventTarget {
  state = 'running'
  refuses = false
  calls: string[] = []

  async resume() {
    this.calls.push('resume')
    if (this.refuses) throw new Error('Interrupted')
    this.change('running')
  }

  change(state: string) {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

describe('the audio context', () => {
  let context: FakeContext
  let audio: AudioContext
  let mic: FakeMic

  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] })
    globalThis.document = new EventTarget() as Document
    context = new FakeContext()
    audio = context as unknown as AudioContext
    mic = new FakeMic()
    Mic.setDriver(mic)
  })

  afterEach(() => {
    mock.timers.reset()
    delete (globalThis as { document?: Document }).document
  })

  it('is left alone while it runs, or once closed', () => {
    resumeContext(audio)
    context.state = 'closed'
    resumeContext(audio)
    assert.deepEqual(context.calls, [])
  })

  it('comes back by itself when it stops during a call', async () => {
    keepRunning(audio)
    await mic.start()
    context.change('suspended')
    assert.deepEqual(context.calls, [], 'not at once')

    mock.timers.tick(500)
    await settle()
    assert.equal(context.state, 'running')
  })

  it('stays suspended when no call uses it', () => {
    keepRunning(audio)
    context.change('suspended')
    mock.timers.tick(500)
    document.dispatchEvent(new Event('mousedown'))
    assert.deepEqual(context.calls, [])
  })

  it('waits for a gesture when the browser refuses to resume it', async () => {
    keepRunning(audio)
    await mic.start()
    context.refuses = true
    context.change('interrupted')
    mock.timers.tick(500)
    await settle()
    assert.equal(context.state, 'interrupted')

    context.refuses = false
    document.dispatchEvent(new Event('touchend'))
    await settle()
    assert.equal(context.state, 'running')
  })
})
