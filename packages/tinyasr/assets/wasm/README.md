# tinyasr WebAssembly builds

`tinyasr.wasm` and `tinyasr-relaxed.wasm` are the single thread builds of
[tinyasr](https://github.com/dkaraush/tinyasr), copied unmodified from its
`web/` folder at commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`. They are
licensed under the Apache License 2.0, see `LICENSE`.

Both hold version 10 of the library, which reads the model files pinned in
`src/hub.ts`. Update the two together:

```bash
COMMIT=<commit of dkaraush/tinyasr>
curl -fLO https://raw.githubusercontent.com/dkaraush/tinyasr/$COMMIT/web/tinyasr.wasm
curl -fLO https://raw.githubusercontent.com/dkaraush/tinyasr/$COMMIT/web/tinyasr-relaxed.wasm
```
