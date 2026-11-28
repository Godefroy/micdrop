import {
  MicdropDevice,
  MicdropStorageKeys,
  SpeakerDriver,
  storage,
} from '@micdrop/client'
import type { WebRtcPlayer } from './platform'

// The client plays the last frame sent about this long after the server says
// it is done, once it went through the network and the jitter buffer
const PLAYOUT_DELAY = 200 // ms
const VOLUME_INTERVAL = 100 // ms

/**
 * The speaker of a call on WebRTC.
 *
 * The voice arrives as a track the platform plays on its own, so nothing is
 * queued here: the server says when it starts and stops sending, and an
 * interruption mutes the track until the next answer starts.
 */
export class WebRtcSpeaker extends SpeakerDriver {
  private player?: WebRtcPlayer
  private playing = false
  // Interrupted: what still arrives of the previous answer stays quiet
  private silenced = false
  private stopTimer?: ReturnType<typeof setTimeout>
  private volumeTimer?: ReturnType<typeof setInterval>
  private _deviceId: string | undefined

  get isPlaying(): boolean {
    return this.playing
  }

  get deviceId(): string | undefined {
    return this._deviceId
  }

  /** Plays through a player, once the remote track arrived */
  attach(player: WebRtcPlayer) {
    this.player = player
    player.setMuted(this.silenced)
    const deviceId =
      this._deviceId ?? storage.getItem(MicdropStorageKeys.SpeakerDevice)
    if (deviceId) {
      player.setOutputDevice?.(deviceId).catch(() => undefined)
    }
  }

  /** The server started sending an answer */
  playbackStarted() {
    this.clearStopTimer()
    if (this.silenced) {
      this.silenced = false
      this.player?.setMuted(false)
    }
    this.setPlaying(true)
  }

  /** The server sent the last of the answer */
  playbackStopped() {
    this.clearStopTimer()
    this.stopTimer = setTimeout(() => this.setPlaying(false), PLAYOUT_DELAY)
  }

  async start() {}

  // The voice arrives on the track, never as chunks
  play() {}

  stopAudio() {
    this.clearStopTimer()
    this.silenced = true
    this.player?.setMuted(true)
    this.setPlaying(false)
  }

  async stop() {
    this.stopAudio()
  }

  async changeDevice(deviceId: string) {
    await this.player?.setOutputDevice?.(deviceId)
    this._deviceId = deviceId
    storage.setItem(MicdropStorageKeys.SpeakerDevice, deviceId)
  }

  async getDevices(): Promise<MicdropDevice[]> {
    return (await this.player?.getOutputDevices?.()) ?? []
  }

  /** Lets go of the player, at the end of the call */
  detach() {
    this.clearStopTimer()
    this.setPlaying(false)
    this.player?.destroy()
    this.player = undefined
  }

  private setPlaying(playing: boolean) {
    if (playing === this.playing) return
    this.playing = playing
    if (playing) {
      this.emit('StartPlaying')
      this.volumeTimer = setInterval(() => {
        const volume = this.player?.getVolume?.()
        if (volume !== undefined) this.emit('Volume', volume)
      }, VOLUME_INTERVAL)
    } else {
      if (this.volumeTimer) clearInterval(this.volumeTimer)
      this.volumeTimer = undefined
      this.emit('StopPlaying')
    }
  }

  private clearStopTimer() {
    if (!this.stopTimer) return
    clearTimeout(this.stopTimer)
    this.stopTimer = undefined
  }
}
