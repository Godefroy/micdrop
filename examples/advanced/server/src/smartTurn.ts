import { SmartTurn, SmartTurnOptions } from '@micdrop/smart-turn'
import { NodeSmartTurnModel } from '@micdrop/smart-turn/node'

// The checkpoint is a few megabytes, so it is loaded once and every call
// shares it. Only the audio of a turn is per call.
let model: NodeSmartTurnModel | undefined

/**
 * Turn detection for one call, weighed on this server.
 *
 * Asked for when the server finds the turns, which it then ends too.
 */
export async function createSmartTurn(
  options: Omit<SmartTurnOptions, 'model'> = {}
): Promise<SmartTurn> {
  if (!model) {
    model = new NodeSmartTurnModel()
    await model.load()
  }
  return new SmartTurn({ ...options, model })
}
