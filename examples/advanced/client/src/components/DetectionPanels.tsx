import { useMicdropState } from '@micdrop/react'
import { PiWaveformBold } from 'react-icons/pi'
import {
  DetectionSide,
  SMART_TURN_HELP,
  useDetection,
  VAD_INFO,
  vads,
} from '../detection'
import DetectorCard from './DetectorCard'
import SileroVADSettings from './SileroVADSettings'
import SmartTurnSettings from './SmartTurnSettings'
import VADIndicator from './VADIndicator'
import VolumeVADSettings from './VolumeVADSettings'
import Panel from './ui/Panel'
import Segmented from './ui/Segmented'

const SIDE_OPTIONS: { value: DetectionSide; label: string }[] = [
  { value: 'browser', label: 'Browser' },
  { value: 'server', label: 'Server' },
]

const SIDE_HELP: Record<DetectionSide, string> = {
  browser:
    'The detectors below find each turn in the browser, which sends only the speech. Changes apply right away.',
  server:
    'The browser streams the microphone whole and the server runs the detectors below, with their settings, as it does on a phone line. Changes apply on the next call.',
}

/**
 * Every detector the call can run, each one switchable on its own, and the
 * side they all run on.
 *
 * Voice detection says what is worth sending, turn detection says when the
 * turn is over, so the two answer different questions and stack rather than
 * replace each other. They run on the same side: a server that finds the
 * turns ends them too, since the browser never sees one.
 */
export default function DetectionPanels() {
  const { isStarted, isStarting } = useMicdropState()
  const {
    vads: enabled,
    smartTurn: turnEnabled,
    side,
    loading,
    error,
    toggleVAD,
    toggleSmartTurn,
    setSide,
  } = useDetection()

  const inCall = isStarted || isStarting
  const onServer = side === 'server'
  // The server keeps what it was given until the call ends
  const lockedReason =
    onServer && inCall
      ? 'Stop the call to change what the server runs'
      : undefined
  const lastOneOn = VAD_INFO.filter((info) => enabled[info.name]).length === 1

  return (
    <>
      <Panel
        title="Detection"
        icon={<PiWaveformBold className="h-4 w-4" />}
        description={SIDE_HELP[side]}
      >
        <Segmented
          label="Where the detectors run"
          options={SIDE_OPTIONS}
          value={side}
          disabled={inCall}
          onChange={setSide}
        />
      </Panel>

      {VAD_INFO.map((info) => (
        <DetectorCard
          key={info.name}
          name={info.label}
          description={info.help}
          enabled={enabled[info.name]}
          // The microphone always keeps one way of hearing speech
          lockedOn={enabled[info.name] && lastOneOn}
          lockedReason={lockedReason}
          onToggle={(next) => toggleVAD(info.name, next)}
          // On the server, the browser runs no detector to show
          status={
            enabled[info.name] && !onServer ? (
              <VADIndicator vad={vads[info.name]} />
            ) : undefined
          }
        >
          {info.name === 'volume' ? (
            <VolumeVADSettings vad={vads.volume} />
          ) : (
            <SileroVADSettings vad={vads.silero} />
          )}
        </DetectorCard>
      ))}

      <DetectorCard
        name="Smart Turn"
        description={SMART_TURN_HELP}
        enabled={turnEnabled}
        lockedReason={lockedReason}
        onToggle={toggleSmartTurn}
        note={loading ? 'Loading the model' : undefined}
      >
        <SmartTurnSettings />
      </DetectorCard>

      {error && (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs leading-relaxed text-danger">
          {error}
        </p>
      )}
    </>
  )
}
