import {
  getVolume,
  Mic,
  MicdropClientTransportFactory,
  resample,
  VOLUME_SAMPLE_RATE,
} from '@micdrop/client'
import {
  WebRtcClientOptions,
  WebRtcClientTransport,
  WebRtcPlatform,
  WebRtcPlayer,
} from './client'

export * from './client'
export * from './protocol'

/**
 * WebRTC as a browser has it. The microphone track is the one the client
 * already records from, so the VAD and the server hear the same audio, and
 * the voice of the assistant plays through an audio element, which lets the
 * browser cancel its echo.
 */
export const webPlatform: WebRtcPlatform = {
  get RTCPeerConnection() {
    return globalThis.RTCPeerConnection
  },

  async getMicTrack() {
    const stream = Mic.mediaStream
    const track = stream?.getAudioTracks()[0]
    if (stream && track) return { track, stream }

    // A microphone driver without a stream: the call opens its own
    const own = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    return {
      track: own.getAudioTracks()[0],
      stream: own,
      release: () => own.getTracks().forEach((t) => t.stop()),
    }
  },

  createPlayer(track: MediaStreamTrack, stream?: MediaStream): WebRtcPlayer {
    const source = stream ?? new MediaStream([track])
    const element = new Audio()
    element.autoplay = true
    element.srcObject = source
    element.play().catch(() => undefined)

    // Measures what plays, on the same scale as the Micdrop speaker
    let context: AudioContext | undefined
    let analyser: AnalyserNode | undefined
    let samples: Float32Array<ArrayBuffer> | undefined
    try {
      context = new AudioContext()
      analyser = context.createAnalyser()
      analyser.fftSize = 2048
      context.createMediaStreamSource(source).connect(analyser)
      samples = new Float32Array(analyser.fftSize)
    } catch {
      context = undefined
    }

    return {
      setMuted: (muted) => {
        element.muted = muted
      },
      getVolume: () => {
        if (!analyser || !samples || !context) return undefined
        analyser.getFloatTimeDomainData(samples)
        return getVolume(
          resample(samples, context.sampleRate, VOLUME_SAMPLE_RATE)
        )
      },
      setOutputDevice: async (deviceId) => {
        await (element as any).setSinkId?.(
          deviceId === 'default' ? '' : deviceId
        )
      },
      getOutputDevices: async () => {
        const devices = await navigator.mediaDevices.enumerateDevices()
        return devices
          .filter((device) => device.kind === 'audiooutput')
          .map((device) => ({
            id: device.deviceId,
            label: device.label,
            kind: 'audiooutput' as const,
          }))
      },
      destroy: () => {
        element.pause()
        element.srcObject = null
        context?.close().catch(() => undefined)
      },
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
  return () => new WebRtcClientTransport({ ...options, platform: webPlatform })
}
