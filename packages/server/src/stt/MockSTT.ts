import { STT } from './STT'

export class MockSTT extends STT {
  private i = 0
  private timers = new Set<ReturnType<typeof setTimeout>>()

  async transcribe() {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      this.emit('Transcript', `User Message ${this.i++}`)
    }, 300)
    this.timers.add(timer)
  }

  destroy() {
    // Nothing is left running once the call is over
    this.timers.forEach(clearTimeout)
    this.timers.clear()
    super.destroy()
  }
}
