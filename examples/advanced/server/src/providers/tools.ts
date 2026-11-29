import {
  endCallTool,
  ignoreNoiseTool,
  semanticTurnTool,
  Tool,
} from '@micdrop/server'
import { AutoOptions } from './types'

/** The built-in tools the client left on */
export function autoTools(auto: AutoOptions): Tool[] {
  const tools: Tool[] = []
  if (auto.autoEndCall) tools.push(endCallTool())
  if (auto.autoSemanticTurn) tools.push(semanticTurnTool())
  if (auto.autoIgnoreUserNoise) tools.push(ignoreNoiseTool())
  return tools
}
