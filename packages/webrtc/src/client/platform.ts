import type { MicdropDevice } from '@micdrop/client'

/** The microphone track a call sends */
export interface WebRtcMicTrack {
  track: any
  stream?: any
  /** Releases the microphone, when the call opened it for itself */
  release?(): void
}

/** Plays the voice of the assistant, which arrives as a remote track */
export interface WebRtcPlayer {
  setMuted(muted: boolean): void
  /** Level of what plays, in decibels, when the platform can measure it */
  getVolume?(): number | undefined
  setOutputDevice?(deviceId: string): Promise<void>
  getOutputDevices?(): Promise<MicdropDevice[]>
  destroy(): void
}

/**
 * What WebRTC takes on each platform: the browser has it built in, React
 * Native gets it from react-native-webrtc, and the test suite from werift.
 */
export interface WebRtcPlatform {
  /** The constructor of the peer connection */
  RTCPeerConnection: new (configuration: { iceServers?: any[] }) => any
  /** Opens or reuses the microphone, as a track to send */
  getMicTrack(): Promise<WebRtcMicTrack>
  /**
   * Plays the remote track of the assistant
   * @param track - The remote audio track
   * @param stream - Its stream, when the platform gives one
   */
  createPlayer(track: any, stream?: any): WebRtcPlayer
  /** Posts the offer, the global fetch by default */
  fetch?: typeof fetch
}
