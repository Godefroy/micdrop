/**
 * What travels between the WebRTC client and server besides the audio.
 *
 * The offer goes to the server with an HTTP POST, the answer comes back in its
 * response, and the call then runs on a data channel named
 * {@link DATA_CHANNEL_LABEL}. It carries the text messages of the Micdrop
 * protocol, the same as a WebSocket, and the few below that only a transport
 * carrying the audio as a track needs.
 */

/** Label of the data channel of a call */
export const DATA_CHANNEL_LABEL = 'micdrop'

/** What the client posts to start a call */
export interface MicdropWebRtcOffer {
  type: 'offer'
  sdp: string
  /** Parameters of the call, which `waitForParams` hands back */
  params?: Record<string, any>
}

/** What the server answers */
export interface MicdropWebRtcAnswer {
  type: 'answer'
  sdp: string
}

/**
 * The server started sending the assistant voice. A WebSocket client knows it
 * from the chunks it plays, a WebRTC one only hears a track.
 */
export const PLAYBACK_START = 'PlaybackStart'

/** The server sent the last of the assistant voice */
export const PLAYBACK_STOP = 'PlaybackStop'

/**
 * Writes the start of a turn with the audio before it that belongs to it,
 * which the server takes back from the stream of the track
 * @param preroll - Duration of that audio, in ms
 */
export function encodeStartSpeaking(preroll = 0): string {
  return preroll > 0 ? `StartSpeaking ${Math.round(preroll)}` : 'StartSpeaking'
}

/**
 * Reads a start of turn written by {@link encodeStartSpeaking}
 * @returns The preroll in ms, or undefined when the text is something else
 */
export function decodeStartSpeaking(text: string): number | undefined {
  if (text === 'StartSpeaking') return 0
  const match = /^StartSpeaking (\d+)$/.exec(text)
  return match ? Number(match[1]) : undefined
}
