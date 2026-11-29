import type { MicdropClientTransportFactory } from '@micdrop/client'
import { mediaDevices, RTCPeerConnection } from 'react-native-webrtc'
import {
  WebRtcClientOptions,
  WebRtcClientTransport,
  WebRtcPlatform,
} from './client'

export * from './client'
export * from './protocol'

/**
 * WebRTC on a phone, from react-native-webrtc.
 *
 * The native Micdrop microphone hands no stream over, so the call opens its
 * own track. Without the samples, the client cannot find the turns from it:
 * the server detects them, with `turns.vad` in its config. The voice of the
 * assistant plays on its own, as every remote track does with
 * react-native-webrtc.
 */
export const reactNativePlatform: WebRtcPlatform = {
  RTCPeerConnection: RTCPeerConnection as any,

  async getMicTrack() {
    const stream = await mediaDevices.getUserMedia({ audio: true })
    return {
      track: stream.getAudioTracks()[0],
      stream,
      release: () => stream.getTracks().forEach((track) => track.stop()),
    }
  },

  createPlayer(track) {
    return {
      setMuted: (muted) => {
        track.enabled = !muted
      },
      destroy: () => undefined,
    }
  },
}

/**
 * Creates the transport of each call, to hand to `MicdropClient` as
 * `transport`
 * @param options - Address of the offer, headers and ICE servers
 */
export function webRtcTransport(
  options: WebRtcClientOptions
): MicdropClientTransportFactory {
  return () =>
    new WebRtcClientTransport({ ...options, platform: reactNativePlatform })
}
