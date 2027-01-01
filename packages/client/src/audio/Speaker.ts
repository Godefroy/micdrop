import { EventEmitter } from 'eventemitter3'
import {
  ComponentLogger,
  type Logger,
  type MicdropLoggerInput,
  MicdropStorageKeys,
  storage,
} from '@micdrop/core'
import { DEFAULT_SAMPLE_RATE } from '@micdrop/core'
import { MicdropDevice, SpeakerDriver } from './types'

export interface SpeakerEvents {
  StartPlaying: void
  StopPlaying: void
  /** Level of the audio being played */
  Volume: [number]
  /** The audio engine is stuck (true) or runs again (false), see `isBlocked` */
  Blocked: [boolean]
}

/**
 * The speaker, as a single object shared by the whole app.
 *
 * It wraps a {@link SpeakerDriver} and plays the PCM sent by the server as it
 * arrives, at the rate the server announces.
 */
export class SpeakerController extends EventEmitter<SpeakerEvents> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'speaker',
    () => undefined
  )

  /** Logs what the speaker does, under the logger of the client running it */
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

  private driver: SpeakerDriver | undefined

  /** Last level measured, in decibels, between -Infinity and 0 */
  public volume = -Infinity

  /**
   * Replaces the audio driver, to play sound with another library
   * @param driver - The driver to play with
   */
  setDriver(driver: SpeakerDriver) {
    if (this.driver === driver) return
    if (this.driver) {
      this.driver.off('StartPlaying', this.onStartPlaying)
      this.driver.off('StopPlaying', this.onStopPlaying)
      this.driver.off('Volume', this.onVolume)
      this.driver.off('Blocked', this.onBlocked)
    }
    this.driver = driver
    driver.on('StartPlaying', this.onStartPlaying)
    driver.on('StopPlaying', this.onStopPlaying)
    driver.on('Volume', this.onVolume)
    driver.on('Blocked', this.onBlocked)
  }

  getDriver(): SpeakerDriver {
    if (!this.driver) {
      throw new Error(
        'No speaker driver. Import @micdrop/web in a browser or @micdrop/react-native on a phone, or call Speaker.setDriver().'
      )
    }
    return this.driver
  }

  get isPlaying(): boolean {
    return this.driver?.isPlaying ?? false
  }

  /**
   * Whether the audio engine is stuck while a call uses it. The browser of an
   * app (a WebView) may keep it stopped until the page is tapped: the
   * assistant then seems to speak while nothing is heard, and the microphone
   * records nothing. Ask the user to tap the page when it is true.
   */
  get isBlocked(): boolean {
    return this.driver?.isBlocked ?? false
  }

  get deviceId(): string | undefined {
    return this.driver?.deviceId
  }

  /** Prepares the audio graph, called before the first chunk arrives */
  async start() {
    const driver = this.getDriver()
    await driver.start()

    // Play through the output chosen last time, when it is still there
    const saved = storage.getItem(MicdropStorageKeys.SpeakerDevice)
    if (saved && saved !== driver.deviceId) {
      try {
        await driver.changeDevice(saved)
      } catch {
        storage.removeItem(MicdropStorageKeys.SpeakerDevice)
      }
    }
  }

  /**
   * Queues samples for playback, right after the ones already queued
   * @param pcm - Mono samples as 16 bits integers, or the bytes holding them
   * @param sampleRate - Sample rate of `pcm`, in Hz
   */
  playAudio(pcm: Int16Array | ArrayBuffer, sampleRate = DEFAULT_SAMPLE_RATE) {
    try {
      const samples = pcm instanceof Int16Array ? pcm : new Int16Array(pcm)
      this.getDriver().play(samples, sampleRate)
    } catch (error) {
      this.logger.error('Playing audio failed', { error })
    }
  }

  /** Drops everything queued and stops playing immediately */
  stopAudio() {
    this.driver?.stopAudio()
  }

  /** Releases the audio graph */
  async stop() {
    await this.driver?.stop()
    this.volume = -Infinity
  }

  /**
   * Plays through another output
   * @param deviceId - Output device, or route on a phone
   */
  async changeDevice(deviceId: string) {
    await this.getDriver().changeDevice(deviceId)
    storage.setItem(MicdropStorageKeys.SpeakerDevice, deviceId)
  }

  /** Lists the output devices the system offers */
  async getDevices(): Promise<MicdropDevice[]> {
    if (!this.driver) return []
    return this.driver.getDevices()
  }

  /**
   * Plays by another route, for when the microphone hears the current one
   * @returns False if the platform has no other route to offer
   */
  async useEchoFallback(): Promise<boolean> {
    return (await this.driver?.useEchoFallback()) ?? false
  }

  /** Goes back to the usual route */
  resetEchoFallback() {
    this.driver?.resetEchoFallback()
  }

  private onStartPlaying = () => this.emit('StartPlaying')
  private onStopPlaying = () => {
    this.volume = -Infinity
    this.emit('StopPlaying')
  }
  private onBlocked = (blocked: boolean) => this.emit('Blocked', blocked)
  private onVolume = (volume: number) => {
    this.volume = volume
    this.emit('Volume', volume)
  }
}
