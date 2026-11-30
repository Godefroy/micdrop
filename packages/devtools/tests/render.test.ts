import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TimelineEvent } from '../src/core'
import { buildTurns } from '../src/core/buildTurns'
import {
  activityOf,
  conversationOf,
  escapeHtml,
  renderEvents,
  renderTimeline,
} from '../src/ui/render'

const stamp = (list: any[]): TimelineEvent[] =>
  list.map((event, i) => ({ ...event, at: 1000 + i * 100 }))

describe('render', () => {
  it('escapes what the user and the model wrote', () => {
    assert.equal(
      escapeHtml(`<img src=x onerror="alert('1')">`),
      '&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;'
    )
    const html = renderTimeline(
      buildTurns(
        stamp([
          { type: 'userStart' },
          { type: 'message', message: { role: 'user', content: '<b>hi</b>' } },
        ])
      ),
      2000
    )
    assert.ok(html.includes('&lt;b&gt;hi&lt;/b&gt;'))
    assert.ok(!html.includes('<b>hi</b>'))
  })

  it('reads who has the floor from the last events', () => {
    assert.equal(activityOf([]), 'idle')
    assert.equal(
      activityOf(stamp([{ type: 'callStart' }, { type: 'userStart' }])),
      'userSpeaking'
    )
    assert.equal(
      activityOf(
        stamp([
          { type: 'callStart' },
          { type: 'userStart' },
          { type: 'userStop' },
          { type: 'processing' },
        ])
      ),
      'processing'
    )
    assert.equal(
      activityOf(stamp([{ type: 'callStart' }, { type: 'callStop' }])),
      'idle'
    )
  })

  it('strikes out the user message the server cancelled', () => {
    const items = conversationOf(
      stamp([
        { type: 'message', message: { role: 'user', content: 'Hmm' } },
        { type: 'userMessageCancelled' },
        { type: 'message', message: { role: 'user', content: 'Hello' } },
      ])
    )
    assert.deepEqual(
      items.map((entry) => entry.cancelled),
      [true, false]
    )
  })

  it('lists every event with its time from the start', () => {
    const html = renderEvents(
      stamp([
        { type: 'callStart' },
        {
          type: 'toolCall',
          toolCall: { name: 'clock', parameters: {}, output: 'noon' },
        },
      ])
    )
    assert.ok(html.includes('+0.100s'))
    assert.ok(html.includes('data-key="event-1"'))
  })
})
