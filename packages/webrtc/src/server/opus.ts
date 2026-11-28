import OpusScript from 'opusscript'

/** Rate of the audio the encoder takes, and of the RTP clock of Opus */
export const OPUS_SAMPLE_RATE = 48000

/** Samples in one frame of 20 ms at 48 kHz */
export const OPUS_FRAME_SAMPLES = 960

/** Rate the decoder hands the user audio at, the one of the server */
export const OPUS_DECODE_RATE = 16000

/**
 * Encodes the assistant voice and decodes the user, one per call.
 *
 * The default runs libopus compiled to WebAssembly, with nothing to build.
 * A server that holds many calls can bring a native binding instead.
 */
export interface OpusCodec {
  /**
   * Encodes one frame
   * @param pcm - 960 samples of PCM16 mono at 48 kHz, 20 ms
   * @returns One Opus packet
   */
  encode(pcm: Buffer): Buffer

  /**
   * Decodes one packet
   * @param packet - An Opus packet, mono or stereo
   * @returns PCM16 mono at 16 kHz
   */
  decode(packet: Buffer): Buffer

  /** Releases the codec */
  destroy(): void
}

/** Creates the codec of a call */
export type OpusCodecFactory = () => OpusCodec

/** The codec on libopus compiled to WebAssembly, through opusscript */
export function createOpusScriptCodec(): OpusCodec {
  const encoder = new OpusScript(
    OPUS_SAMPLE_RATE,
    1,
    OpusScript.Application.VOIP
  )
  const decoder = new OpusScript(
    OPUS_DECODE_RATE,
    1,
    OpusScript.Application.VOIP
  )
  return {
    encode: (pcm) => encoder.encode(pcm, OPUS_FRAME_SAMPLES),
    decode: (packet) => decoder.decode(packet),
    destroy: () => {
      encoder.delete()
      decoder.delete()
    },
  }
}
