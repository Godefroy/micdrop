import { useMicdropState } from '@micdrop/react'
import { PiCpuBold } from 'react-icons/pi'
import { TransportName, useDetection } from '../detection'
import { useProviders } from '../providers'
import AgentOptions from './AgentOptions'
import PromptSettings from './PromptSettings'
import ProvidersFields from './ProvidersFields'
import ResetButton from './ResetButton'
import Group from './ui/Group'
import Panel from './ui/Panel'
import Select from './ui/Select'

/**
 * Everything the client sends when a call starts.
 *
 * These settings travel to the server rather than acting in the browser, so
 * they can only change between calls, and they sit in one panel that says so.
 * Inside it they are read as separate subjects, which is what the single
 * scrolling list they used to be never made clear.
 */
export default function ServerPanel() {
  const { isStarted } = useMicdropState()
  const { transport, setTransport } = useDetection()
  const { resetAll } = useProviders()

  // The transport is stored with the detectors, so the panel puts it back
  // itself rather than through the providers store
  const handleReset = () => {
    resetAll()
    setTransport('websocket')
  }

  return (
    <Panel title="Call setup" icon={<PiCpuBold className="h-4 w-4" />}>
      {/* The language and the providers open the panel under its own title,
          the language being no provider */}
      <ProvidersFields />

      <PromptSettings />
      <AgentOptions />

      <Group title="Transport" className="border-t border-line pt-4">
        <Select
          aria-label="Transport"
          className="w-full"
          value={transport}
          disabled={isStarted}
          onChange={(event) =>
            setTransport(event.target.value as TransportName)
          }
        >
          <option value="websocket">WebSocket</option>
          <option value="webrtc">WebRTC</option>
        </Select>
      </Group>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        {isStarted && (
          <p className="text-xs text-faint">
            Stop the call to change any of this.
          </p>
        )}
        <ResetButton onClick={handleReset} disabled={isStarted} />
      </div>
    </Panel>
  )
}
