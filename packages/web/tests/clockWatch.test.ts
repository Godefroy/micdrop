import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { watchClock } from '../src/audio/clockWatch'

describe('the clock watch', () => {
  let clock: { currentTime: number }
  let inUse: boolean
  let hidden: boolean
  let changes: boolean[]
  let resumes: number
  let stop: () => void

  beforeEach(() => {
    mock.timers.enable({ apis: ['setInterval'] })
    clock = { currentTime: 0 }
    inUse = true
    hidden = false
    changes = []
    resumes = 0
    stop = watchClock(clock, {
      isInUse: () => inUse,
      isHidden: () => hidden,
      resume: () => resumes++,
      onBlockedChange: (blocked) => changes.push(blocked),
    })
  })

  afterEach(() => {
    stop()
    mock.timers.reset()
  })

  it('stays quiet while the clock moves', () => {
    for (let i = 0; i < 10; i++) {
      clock.currentTime += 0.5
      mock.timers.tick(500)
    }
    assert.deepEqual(changes, [])
  })

  it('tells when the clock stands still during a call, and when it moves again', () => {
    mock.timers.tick(1000)
    assert.deepEqual(changes, [], 'a short pause is no reason yet')
    mock.timers.tick(500)
    assert.deepEqual(changes, [true])
    assert.equal(resumes, 1)

    mock.timers.tick(500)
    assert.equal(resumes, 2, 'tried again at every read')

    clock.currentTime = 0.5
    mock.timers.tick(500)
    assert.deepEqual(changes, [true, false])
  })

  it('ignores a clock that stands still outside of a call or in a hidden page', () => {
    inUse = false
    mock.timers.tick(3000)
    inUse = true
    hidden = true
    mock.timers.tick(3000)
    assert.deepEqual(changes, [])
  })

  it('lets go of the blocked state when stopped', () => {
    mock.timers.tick(1500)
    stop()
    assert.deepEqual(changes, [true, false])
  })
})
