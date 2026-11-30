import { EventEmitter } from 'eventemitter3'
import {
  AudioFilter,
  AudioFilterChain,
  ComponentLogger,
  LevelTracker,
  type Logger,
  type MicdropLoggerInput,
} from '@micdrop/core'
import { MicDriver, MicdropDevice, MicEvents } from './types'
// How long the captured audio is timed before its rate is judged
const RATE_CHECK_DURATION = 2000 // ms
// How far the delivered rate may drift from the announced one
const RATE_TOLERANCE = 0.15

/**
 * The microphone, as a single object shared by the whole app.
 *
 * It wraps a {@link MicDriver}, the browser one or the native one, and turns
 * the samples it captures into the level used by the VAD and by level meters.
 * Nothing here knows which platform it runs on.
 */
export class MicController extends EventEmitter<MicEvents> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'mic',
    () => undefined
  )

  /** Logs what the microphone does, under the logger of the client running it */
  get logger(): Logger {
    return this.componentLogger.logger
  }

  /**
   * Sets the logger by hand, which wins over the one of the client
   * @deprecated Pass `logger` to the options of the client
   */
  set logger(input: MicdropLoggerInput | undefined) {
    this.componentLogger.set(input)
  }

  /** Logs under a parent logger, the one of the client */
  attachLogger(parent: Logger) {
    this.componentLogger.attach(parent)
  }

  private driver: MicDriver | undefined
  private level = new LevelTracker()
  private rateCheckedAt = 0
  private rateCheckSamples = 0
  private rateWarned = false
  private filters?: AudioFilterChain

  /** Last level measured, in decibels, between -Infinity and 0 */
  public volume = -Infinity

  /**
   * Replaces the audio driver, to record with another library
   * @param driver - The driver to record with
   */
  setDriver(driver: MicDriver) {
    if (this.driver === driver) return
    if (this.driver) {
      this.driver.off('Frames', this.onFrames)
      this.driver.off('DeviceChange', this.onDeviceChange)
      this.driver.off('Error', this.onError)
    }
    this.driver = driver
    driver.on('Frames', this.onFrames)
    driver.on('DeviceChange', this.onDeviceChange)
    driver.on('Error', this.onError)
  }

  getDriver(): MicDriver {
    if (!this.driver) {
      throw new Error(
        'No microphone driver. Import @micdrop/web in a browser or @micdrop/react-native on a phone, or call Mic.setDriver().'
      )
    }
    return this.driver
  }

  get isStarted(): boolean {
    return this.driver?.isStarted ?? false
  }

  get deviceId(): string | undefined {
    return this.driver?.deviceId
  }

  /** Whether echo cancellation is on, undefined when nobody knows */
  get echoCancellation(): boolean | undefined {
    return this.driver?.echoCancellation
  }

  /** The media stream being recorded, on the platforms that record into one */
  get mediaStream(): MediaStream | undefined {
    return this.driver?.mediaStream
  }

  /**
   * Filters the captured audio before anything hears it: the VAD, the level
   * meters and the transport, one filter after the other.
   *
   * Suits a platform that captures without noise suppression of its own. A
   * browser already removes noise when asked, and a WebRTC transport sends
   * the media stream as the system records it, without these filters.
   * @param filters - The filters, which stay yours to destroy. An empty list
   *   removes them.
   */
  setFilters(filters: AudioFilter[]) {
    if (this.filters) {
      this.filters.removeAllListeners()
      this.filters.reset()
      this.filters = undefined
    }
    if (filters.length === 0) return
    const chain = new AudioFilterChain(filters)
    chain.on('Frames', this.onFilteredFrames)
    chain.on('Error', (error) =>
      this.logger.error('Audio filter failed', { error })
    )
    this.filters = chain
  }

  /**
   * Asks for the microphone permission and starts capturing
   * @param deviceId - Input device to record from, defaults to the system one
   */
  async start(deviceId?: string) {
    this.resetVolume()
    const previous = this.mediaStream
    await this.getDriver().start(deviceId)
    if (this.mediaStream !== previous) this.emit('StreamChange')
  }

  /** Stops capturing and releases the microphone */
  async stop() {
    await this.driver?.stop()
    this.resetVolume()
  }

  /** Lists the input devices the system offers */
  async getDevices(): Promise<MicdropDevice[]> {
    if (!this.driver) return []
    return this.driver.getDevices()
  }

  private onFrames = (frames: Float32Array, sampleRate: number) => {
    this.checkRate(frames.length, sampleRate)
    if (this.filters) this.filters.push(frames, sampleRate)
    else this.onFilteredFrames(frames, sampleRate)
  }

  private onFilteredFrames = (frames: Float32Array, sampleRate: number) => {
    this.emit('Frames', frames, sampleRate)

    const volume = this.level.push(frames, sampleRate)
    if (volume === undefined) return
    this.volume = volume
    this.emit('Volume', volume)
  }

  /**
   * Times the captured audio against the rate it claims to be at.
   *
   * A microphone that announces 16 kHz while delivering 48 kHz sends speech to
   * the server three times too slow, which comes back as a short transcript in
   * a random language. That is invisible otherwise, so it is worth saying out
   * loud once.
   * @param samples - How many samples just arrived
   * @param sampleRate - The rate they are said to be at
   */
  private checkRate(samples: number, sampleRate: number) {
    if (this.rateWarned) return

    const now = Date.now()
    if (this.rateCheckedAt === 0) {
      this.rateCheckedAt = now
      return
    }

    this.rateCheckSamples += samples
    const elapsed = now - this.rateCheckedAt
    if (elapsed < RATE_CHECK_DURATION) return

    const delivered = (this.rateCheckSamples / elapsed) * 1000
    this.rateCheckedAt = now
    this.rateCheckSamples = 0

    if (Math.abs(delivered - sampleRate) / sampleRate <= RATE_TOLERANCE) return

    this.rateWarned = true
    this.logger.warn(
      'The microphone delivers another rate than it announces: speech is sent at the wrong speed, so transcription will be poor',
      { announcedRate: sampleRate, deliveredRate: Math.round(delivered) }
    )
  }

  private onDeviceChange = () => {
    this.emit('DeviceChange')
  }

  private onError = (error: Error) => {
    this.emit('Error', error)
  }

  private resetVolume() {
    this.filters?.reset()
    this.level.reset()
    this.volume = -Infinity
    this.rateCheckedAt = 0
    this.rateCheckSamples = 0
  }
}
