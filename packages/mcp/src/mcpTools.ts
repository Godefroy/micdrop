import { confirmTool, getDefaultLogger, type Tool } from '@micdrop/server'
import { z } from 'zod'

/** A tool as an MCP server lists it */
export interface McpToolInfo {
  name: string
  description?: string
  inputSchema: { type: 'object'; [key: string]: unknown }
  annotations?: {
    title?: string
    readOnlyHint?: boolean
    destructiveHint?: boolean
    [key: string]: unknown
  }
  [key: string]: unknown
}

/** What a tool call returns, as an MCP server sends it */
export interface McpToolResult {
  content?: Array<{ type: string; text?: string; [key: string]: unknown }>
  structuredContent?: unknown
  isError?: boolean
  [key: string]: unknown
}

/**
 * The part of an MCP client the tools use. The `Client` of
 * `@modelcontextprotocol/sdk` fits, connected to its server.
 */
export interface McpClient {
  listTools(params?: { cursor?: string }): Promise<{
    tools: McpToolInfo[]
    nextCursor?: string
  }>
  callTool(
    params: { name: string; arguments?: Record<string, unknown> },
    resultSchema?: undefined,
    options?: { timeout?: number }
  ): Promise<McpToolResult | Record<string, unknown>>
}

/** Picks tools by name, or with a function */
export type McpToolFilter = string[] | ((tool: McpToolInfo) => boolean)

export interface McpToolsOptions {
  /** Only these tools, all of them by default */
  include?: McpToolFilter

  /** Leaves these tools out */
  exclude?: McpToolFilter

  /**
   * Tools that run only once the user agreed to it on the call, see
   * `confirmTool()`. `true` picks the ones the server marks as destructive.
   */
  confirm?: McpToolFilter | true

  /**
   * Called before every call, which runs only if it returns true. The place
   * for a check of the application, a permission for instance.
   */
  approve?: (call: {
    tool: McpToolInfo
    input: Record<string, unknown>
  }) => boolean | Promise<boolean>

  /** Put before the name of every tool, to tell several servers apart */
  prefix?: string

  /** How long a call can take, in ms, the client default otherwise */
  timeout?: number
}

/**
 * Lists the tools of an MCP server, as tools an agent can call.
 *
 * ```ts
 * const client = new Client({ name: 'voice-agent', version: '1.0.0' })
 * await client.connect(new StreamableHTTPClientTransport(new URL(url)))
 * const agent = new OpenaiAgent({
 *   apiKey,
 *   systemPrompt,
 *   tools: await mcpTools(client, { confirm: ['cancel_order'] }),
 * })
 * ```
 */
export async function mcpTools(
  client: McpClient,
  options: McpToolsOptions = {}
): Promise<Tool[]> {
  const infos = await listAllTools(client)
  return infos
    .filter(
      (info) =>
        (!options.include || matches(options.include, info)) &&
        !(options.exclude && matches(options.exclude, info))
    )
    .map((info) => {
      const tool = toTool(client, info, options)
      return needsConfirmation(options.confirm, info) ? confirmTool(tool) : tool
    })
}

async function listAllTools(client: McpClient): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = []
  let cursor: string | undefined
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined)
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  return tools
}

function toTool(
  client: McpClient,
  info: McpToolInfo,
  options: McpToolsOptions
): Tool {
  return {
    name: toolName(info.name, options.prefix),
    description: info.description ?? info.annotations?.title ?? info.name,
    inputSchema: inputSchema(info),
    async execute(input: Record<string, unknown>) {
      if (options.approve && !(await options.approve({ tool: info, input }))) {
        return { error: 'The application did not allow this call' }
      }
      const result = (await client.callTool(
        { name: info.name, arguments: input },
        undefined,
        options.timeout ? { timeout: options.timeout } : undefined
      )) as McpToolResult
      return toolOutput(result)
    },
  }
}

/**
 * Names models accept: letters, digits, `_` and `-`, 64 characters at most
 */
function toolName(name: string, prefix = '') {
  return `${prefix}${name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
}

function inputSchema(info: McpToolInfo): z.ZodObject {
  try {
    const schema = z.fromJSONSchema(info.inputSchema as any)
    if (schema instanceof z.ZodObject) return schema
  } catch (error) {
    getDefaultLogger()
      .child({ component: 'agent', provider: 'mcpTools' })
      .warn('Unreadable schema', { tool: info.name, error })
  }
  // A schema zod cannot read: the model writes any object, the server checks
  return z.looseObject({})
}

/** What the model reads of the result: its data, or its text */
function toolOutput(result: McpToolResult): unknown {
  const text = (result.content ?? [])
    .map((part) => (part.type === 'text' ? part.text : `[${part.type}]`))
    .join('\n')
  if (result.isError) return { error: text || 'The tool failed' }
  if (result.structuredContent !== undefined) return result.structuredContent
  return text
}

function matches(filter: McpToolFilter, info: McpToolInfo): boolean {
  return typeof filter === 'function'
    ? filter(info)
    : filter.includes(info.name)
}

function needsConfirmation(
  confirm: McpToolsOptions['confirm'],
  info: McpToolInfo
): boolean {
  if (!confirm) return false
  if (confirm === true) {
    // The spec reads a tool as destructive unless it says otherwise
    return (
      !info.annotations?.readOnlyHint &&
      info.annotations?.destructiveHint !== false
    )
  }
  return matches(confirm, info)
}
