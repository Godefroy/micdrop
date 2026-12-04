import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import {
  Agent,
  AgentOptions,
  AnswerTransform,
  endCallTool,
  extractJson,
  ignoreNoiseTool,
  MicdropConversationMessage,
  semanticTurnTool,
} from '../src/index'

/** Writes a word, then waits for the test to let it finish */
class SlowAgent extends Agent {
  public signals: AbortSignal[] = []
  public finish: () => void = () => {}

  constructor() {
    super({ systemPrompt: '' })
  }

  protected async generateAnswer(stream: PassThrough, signal: AbortSignal) {
    this.signals.push(signal)
    stream.write('Hello')
    await new Promise<void>((resolve) => (this.finish = resolve))
    if (signal.aborted) return
    this.addAssistantMessage('Hello')
  }
}

const tick = () => new Promise((resolve) => setImmediate(resolve))

function read(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve) => {
    let text = ''
    stream.on('data', (chunk) => (text += chunk.toString()))
    stream.on('end', () => resolve(text))
  })
}

describe('Agent', () => {
  it('is answering until the answer is written', async () => {
    const agent = new SlowAgent()
    assert.equal(agent.isAnswering, false)
    const text = read(agent.answer())
    assert.equal(agent.isAnswering, true)
    await tick()
    agent.finish()
    assert.equal(await text, 'Hello')
    assert.equal(agent.isAnswering, false)
    assert.equal((agent.conversation.at(-1) as any)?.content, 'Hello')
  })

  it('aborts the signal of a cancelled answer', async () => {
    const agent = new SlowAgent()
    agent.answer()
    await tick()
    agent.cancel()
    assert.equal(agent.signals[0].aborted, true)
    assert.equal(agent.isAnswering, false)
    agent.finish()
    await tick()
    assert.equal(agent.conversation.length, 1)
  })

  it('aborts the previous answer when a new one starts', async () => {
    const agent = new SlowAgent()
    agent.answer()
    await tick()
    const firstFinish = agent.finish
    agent.answer()
    await tick()
    assert.equal(agent.signals[0].aborted, true)
    assert.equal(agent.signals[1].aborted, false)
    // The first answer ending leaves the second one going
    firstFinish()
    await tick()
    assert.equal(agent.isAnswering, true)
  })

  it('never calls generateAnswer once cancelled during onBeforeAnswer', async () => {
    let release: () => void = () => {}
    const agent = new SlowAgent()
    ;(agent as any).options.onBeforeAnswer = () =>
      new Promise<void>((resolve) => (release = resolve))
    agent.answer()
    await tick()
    agent.cancel()
    release()
    await tick()
    await tick()
    assert.equal(agent.signals.length, 0)
  })
})

describe('Agent extract', () => {
  /** Writes its answer in the pieces given, then records it whole */
  class PiecesAgent extends Agent {
    constructor(
      private pieces: string[],
      extract?: AgentOptions['extract'],
      transforms?: AnswerTransform[]
    ) {
      super({ systemPrompt: '', extract, transforms })
    }

    protected async generateAnswer(stream: PassThrough) {
      const write = this.answerWriter(stream)
      for (const piece of this.pieces) write(piece)
      const { message, metadata } = this.extract(this.pieces.join(''))
      this.addAssistantMessage(message, metadata)
    }
  }

  async function answer(agent: Agent) {
    let spoken = ''
    const stream = agent.answer()
    stream.on('data', (chunk: Buffer) => (spoken += chunk.toString()))
    await new Promise((resolve) => stream.on('end', resolve))
    const last = agent.conversation[agent.conversation.length - 1]
    return { spoken, last: last as MicdropConversationMessage }
  }

  it('speaks the answer up to the JSON, once', async () => {
    const values: any[] = []
    const { spoken, last } = await answer(
      new PiecesAgent(['Hello', ' there. ', 'Bye {"mood":', '"happy"}'], {
        callback: (value) => values.push(value),
        saveInMetadata: true,
      })
    )
    assert.equal(spoken, 'Hello there. Bye')
    assert.equal(last.content, 'Hello there. Bye')
    assert.deepEqual(last.metadata, { extracted: { mood: 'happy' } })
    assert.deepEqual(values, [{ mood: 'happy' }])
  })

  it('leaves the answer whole without extract', async () => {
    const { spoken, last } = await answer(
      new PiecesAgent(['Use {braces}', ' freely'])
    )
    assert.equal(spoken, 'Use {braces} freely')
    assert.equal(last.content, 'Use {braces} freely')
  })

  it('chains its transforms, in order, on the speech and the message', async () => {
    const noStars: AnswerTransform = {
      speech: () => (text) => text.replaceAll('*', ''),
      message: (message) => ({
        message: message.replaceAll('*', ''),
        metadata: { cleaned: true },
      }),
    }
    const { spoken, last } = await answer(
      new PiecesAgent(['**Hello**', ' there {"mood":', '"happy"}'], undefined, [
        extractJson({ saveInMetadata: true }),
        noStars,
      ])
    )
    assert.equal(spoken, 'Hello there')
    assert.equal(last.content, 'Hello there')
    assert.deepEqual(last.metadata, {
      extracted: { mood: 'happy' },
      cleaned: true,
    })
  })
})

/** Answers nothing, for the tests that only look at its tools */
class IdleAgent extends Agent {
  protected async generateAnswer() {}
}

describe('Agent tools', () => {
  it('takes its tools, built-in ones included, from its options', () => {
    const agent = new IdleAgent({
      systemPrompt: '',
      tools: [
        endCallTool(),
        semanticTurnTool({ description: 'Wait for the end' }),
        ignoreNoiseTool(),
      ],
    })
    assert.deepEqual(
      agent.tools.map((tool) => tool.name),
      ['end_call', 'semantic_turn', 'ignore_user_noise']
    )
    assert.equal(
      agent.getTool('semantic_turn')?.description,
      'Wait for the end'
    )
  })

  it('still reads the deprecated auto options', () => {
    const agent = new IdleAgent({
      systemPrompt: '',
      autoEndCall: 'Hang up on goodbye',
      autoIgnoreUserNoise: true,
    })
    assert.deepEqual(
      agent.tools.map((tool) => tool.name),
      ['end_call', 'ignore_user_noise']
    )
    assert.equal(agent.getTool('end_call')?.description, 'Hang up on goodbye')
  })

  it('lets a tool of the application end the call', async () => {
    const agent = new IdleAgent({ systemPrompt: '' })
    let ended = false
    agent.on('EndCall', () => (ended = true))
    agent.addTool({
      name: 'transfer',
      description: 'Transfer the call',
      execute: (_input, agent) => agent.endCall(),
    })
    await agent.getTool('transfer')?.execute?.({}, agent, {
      toolCallId: 'call_1',
      signal: new AbortController().signal,
    })
    assert.equal(ended, true)
  })
})
