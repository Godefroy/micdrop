# Benchmarks

Measures of Micdrop itself, on providers that answer at once, so the numbers
show what the SDK adds and nothing else. No paid API is called.

## Load test

```bash
pnpm build:vad && pnpm build:server
pnpm bench:load --calls 1000 --turns 5
```

The server runs in its own process, one `MicdropServer` per WebSocket. The
load generator opens the calls in batches of 50 over loopback, and each call
speaks turns of one second of audio at real time pace (ten chunks of 100 ms),
then waits for the whole answer: one second of voice in ten chunks. A short
warm up runs before the baseline, so that compiled code does not count as
memory left over by the calls.

It reports, as JSON:

- `memory`: heap and RSS of the server for each open call, idle, and the peak
  under load
- `serverCpu`: CPU time of the server process while the calls speak
- `eventLoopLag`: how late the event loop of the server runs, under load
- `endOfTurnToFirstAudio`: from the `StopSpeaking` of the client to the first
  byte of the answer it receives, measured by the load generator, which runs
  every client in one process
- `afterHangUp`: calls still open, heap left over compared to the baseline,
  and handles (timers, sockets) still active once every client has left
