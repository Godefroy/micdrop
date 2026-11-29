/** Styles of the panel, scoped to its shadow root */
export const styles = /* css */ `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483000;
  bottom: 12px;
  right: 12px;
  --bg: #0f1115;
  --panel: #151821;
  --raised: #1c2030;
  --border: #272c3a;
  --text: #e6e8ee;
  --muted: #8b93a7;
  --user: #60a5fa;
  --stt: #a78bfa;
  --wait: #64748b;
  --llm: #f59e0b;
  --tts: #f472b6;
  --model: #2dd4bf;
  --felt: #94a3b8;
  --voice: #34d399;
  --good: #34d399;
  --fair: #fbbf24;
  --slow: #f87171;
  font: 12px/1.45 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--text);
}
:host([position='bottom-left']) { right: auto; left: 12px; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button {
  font: inherit;
  color: inherit;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 8px;
  cursor: pointer;
}
button:hover { border-color: var(--muted); }
button:focus-visible { outline: 2px solid var(--user); outline-offset: 1px; }
.num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }

.launcher {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--panel);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.35);
}
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--wait); flex: none; }
.dot.userSpeaking { background: var(--user); }
.dot.processing { background: var(--llm); }
.dot.assistantSpeaking { background: var(--voice); }
.dot.listening { background: var(--muted); }
.dot.reconnecting { background: var(--slow); }

.panel {
  display: flex;
  flex-direction: column;
  width: min(580px, calc(100vw - 24px));
  height: min(62vh, calc(100vh - 24px));
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5);
  overflow: hidden;
}
:host([expanded]) .panel { height: calc(100vh - 24px); width: min(820px, calc(100vw - 24px)); }
.panel header { padding: 8px 10px; border-bottom: 1px solid var(--border); background: var(--panel); }
.bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.bar .title { font-weight: 600; margin-right: 4px; }
.bar .spacer { flex: 1; }
.stats { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 6px; color: var(--muted); }
.stats b { color: var(--text); font-weight: 500; }
.tabs { display: flex; gap: 2px; margin-top: 8px; }
.tabs button { border-radius: 6px 6px 0 0; border-bottom: none; background: transparent; color: var(--muted); }
.tabs button[aria-selected='true'] { background: var(--bg); color: var(--text); border-color: var(--border); }
.body { flex: 1; overflow-y: auto; padding: 8px 10px 12px; }
.empty { color: var(--muted); padding: 24px 8px; text-align: center; }
.empty code { color: var(--text); }

.turn {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: 8px;
  background: var(--panel);
}
.turn.live { border-color: #3b4a6b; }
.turn header, .turn > .head { display: flex; align-items: center; gap: 6px; padding: 0; border: 0; background: none; }
.idx { color: var(--muted); }
.tag { border-radius: 4px; padding: 0 6px; font-size: 11px; background: var(--raised); color: var(--muted); }
.tag.user { color: var(--user); }
.tag.assistant { color: var(--voice); }
.tag.interrupted, .tag.error { color: var(--slow); }
.tag.live { color: var(--fair); }
.model { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.total { margin-left: auto; font-weight: 600; }
.good { color: var(--good); }
.fair { color: var(--fair); }
.slow { color: var(--slow); }

.waterfall {
  position: relative;
  height: 14px;
  margin: 8px 0 4px;
  border-radius: 3px;
  background-color: var(--raised);
  background-image: linear-gradient(to right, rgba(255, 255, 255, 0.07) 1px, transparent 1px);
}
.seg { position: absolute; top: 0; bottom: 0; min-width: 2px; }
.seg + .seg { border-left: 1px solid var(--bg); }
.seg.stt, .key.stt::before { background: var(--stt); }
.seg.wait, .key.wait::before { background: var(--wait); }
.seg.llm, .key.llm::before { background: var(--llm); }
.seg.tts, .key.tts::before { background: var(--tts); }
.seg.model, .key.model::before { background: var(--model); }
.seg.felt, .key.felt::before { background: var(--felt); }
.felt-mark { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--text); opacity: 0.6; }
.legend { display: flex; gap: 10px; flex-wrap: wrap; color: var(--muted); }
.key::before { content: ''; display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 4px; }
.key b { color: var(--text); font-weight: 500; }

.phases { position: relative; height: 6px; margin: 8px 0 6px; border-radius: 3px; background: var(--raised); }
.phase { position: absolute; top: 0; bottom: 0; border-radius: 3px; min-width: 2px; }
.phase.user { background: var(--user); }
.phase.voice { background: var(--voice); }
.tick { position: absolute; top: -3px; width: 2px; height: 12px; background: var(--llm); }

.line { margin: 4px 0; white-space: pre-wrap; word-break: break-word; }
.line .who { font-weight: 600; margin-right: 6px; }
.line.user .who { color: var(--user); }
.line.assistant .who { color: var(--voice); }
.line.system .who, .line.tool .who { color: var(--llm); }
.cancelled { text-decoration: line-through; color: var(--muted); }
.partial { color: var(--muted); font-style: italic; }
details { margin: 4px 0; }
summary { cursor: pointer; color: var(--muted); }
summary b { color: var(--llm); font-weight: 500; }
pre {
  margin: 4px 0 0;
  padding: 6px 8px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  max-height: 240px;
  overflow: auto;
  font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: pre-wrap;
  word-break: break-word;
}
.usage { color: var(--muted); margin-top: 4px; }

.event summary, .event .row { display: flex; gap: 8px; color: var(--text); padding: 1px 0; }
.event .row { padding-left: 14px; }
.event .at { color: var(--muted); min-width: 64px; }
.event .type { color: var(--stt); min-width: 120px; }
.event .info { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`
