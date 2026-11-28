<p align="center">
  <img src="./assets/banner.png" width="760" alt="bye-electron">
</p>

<p align="center">
<a href="https://github.com/boraiks/bye-electron/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/boraiks/bye-electron/ci.yml?branch=main&style=flat&colorA=111111&colorB=333333&label=ci" alt="CI status"></a>
<a href="https://github.com/boraiks/bye-electron/stargazers"><img src="https://img.shields.io/github/stars/boraiks/bye-electron?style=flat&colorA=111111&colorB=333333&label=stars" alt="GitHub stars"></a>
<img src="https://img.shields.io/badge/deps-0-333333?style=flat&colorA=111111&colorB=333333" alt="Zero runtime dependencies">
<img src="https://img.shields.io/badge/target-Tauri%20v2-333333?style=flat&colorA=111111&colorB=333333" alt="Tauri v2">
<a href="#license"><img src="https://img.shields.io/badge/license-MIT-333333?style=flat&colorA=111111&colorB=333333" alt="MIT license"></a>
</p>

<p align="center">
Migrate Electron desktop apps to Tauri v2, and verify IPC behavior still matches.
</p>

## Quick start

Paste into your coding agent inside an Electron repository:

```text
Run npx bye-electron setup, then run bye-electron scan . --write, record golden Electron IPC traffic, scaffold src-tauri/, and port each command in src-tauri/src/commands.rs until bye-electron verify . --cargo-check --strict passes.
```

Or run directly:

```sh
npx bye-electron scan . --write     # static IPC, preload, API, and risk report
npx bye-electron setup              # installs SKILL.md and .mcp.json for coding agents
```

> [!TIP]
> **Agents:** see [`skills/bye-electron/SKILL.md`](./skills/bye-electron/SKILL.md) for the migration loop and flags.

## Benchmark: `draw.io Desktop`

Tested end to end against [`jgraph/drawio-desktop`](https://github.com/jgraph/drawio-desktop) v32.7.4 (Electron `^44.9.3`, 4,247-line ESM main process, 28 IPC channels, 2,748 assets; 3-run medians on Windows 11 x64).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/drawio-launch-dark.gif">
    <img src="./assets/drawio-launch-light.gif" width="880" alt="Side-by-side cold launch of draw.io Desktop v32.7.4: Electron 44 (454.8 MB, 792 ms) vs Tauri v2 (38.2 MB, 58 ms)">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/benchmark-drawio-dark.svg">
    <img src="./assets/benchmark-drawio-light.svg" width="880" alt="draw.io Desktop v32.7.4 benchmark: Electron 44 vs Tauri v2 (454.8 MB to 38.2 MB binary, 792 ms to 58 ms cold launch, 138.0 MB to 48.8 MB main host RAM, 429.8 MB to 410.6 MB full process tree private RAM)">
  </picture>
</p>

On Windows, Tauri v2 uses Chromium-based Edge WebView2, so full process-tree private RAM stays close to Electron (`429.8 -> 410.6 MB`) while binary size, cold launch, and main host RAM drop sharply. On macOS (WKWebView) and Linux (WebKitGTK), renderer RAM avoids Chromium overhead. Smaller apps like [`fixtures/sample-notes`](./fixtures/sample-notes) compile to a `3.98 MB` standalone `.exe`.

<details>
<summary>Full measurements table and CLI output</summary>

Release build flags: `lto = true`, `opt-level = "s"`, `strip = true`, `panic = "abort"`. Process memory sampled via `Win32_Process` at `t+6s` idle.

| Metric | Electron 44 (`draw.io` 32.7.4) | Tauri v2 (`draw_io.exe`) | Change |
| :--- | :--- | :--- | :--- |
| App / binary size | 454.8 MB (367.7 MB runtime + 87.1 MB webapp) | 38.2 MB (single `.exe`, 2,748 assets embedded) | -91.6% (11.9x smaller) |
| Cold window launch | 792 ms (900 / 728 / 792) | 58 ms (78 / 45 / 58) | 13.7x faster (-92.7%) |
| Main host RAM (WS) | 138.0 MB (`electron.exe` main) | 48.8 MB (`draw_io.exe` Rust host) | -64.6% (2.8x less) |
| Full tree private RAM | 429.8 MB (4 Chromium procs) | 410.6 MB (Rust + `msedgewebview2.exe`) | -4.5% |
| IPC & build gate | 28 channels / 24 `rendererReq` actions | 28/28 commands, 3/3 (100%) boot parity | `VERIFIED` (`cargo check` pass) |

```text
bye-electron scan   -> draw.io (32.7.4) | Readiness 100/100 (Grade A) | 28 IPC channels | 8 Tauri v2 plugins
bye-electron verify -> [VERIFIED] 28/28 implemented & registered | 3/3 (100%) IPC parity | cargo check PASSED
```

</details>

<sub>`draw.io` is a trademark of JGraph Holdings Ltd / draw.io AG. Independent migration benchmark of open-source `jgraph/drawio-desktop`; no `draw.io` code or binaries are redistributed here.</sub>

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/how-it-works-dark.svg">
    <img src="./assets/how-it-works-light.svg" width="880" alt="bye-electron pipeline: scan, record, scaffold, port, verify gate loop, and bench">
  </picture>
</p>

- **Deterministic scan & lowering:** Zero LLM API keys. Extracts IPC channels, `contextBridge` APIs, multiplexed `switch (args.action)` routers, capabilities, and blockers, and auto-ports standard handlers (`shell`, `clipboard`, `app`, window controls, `fs` checks, `path.dirname`) directly to Rust (`--no-autoport` for stubs only).
- **Non-breaking bridge:** Writes `electron-shim.js` (no-op under Electron; activates only under `window.__TAURI__`) supporting Promise and callback preload APIs plus `listenOnce`.
- **Strict verification gate:** `record` captures live Electron IPC (CJS + ESM) via `NODE_OPTIONS`; `verify --cargo-check --strict` passes only when zero stubs remain, configs validate, `unsafe` blocks are audited, IPC payloads match under deep JSON diff, and `cargo check` succeeds.
- **Live OS benchmarking:** `bench . --run` walks the full OS process tree (`Win32_Process` / `ps`), including WebView child processes, across `--trials` runs.
- **Scope & agents:** Covers standard desktop APIs, WebSockets (`tauri-plugin-websocket`), and custom `protocol.handle` schemes (`register_uri_scheme_protocol`); `BrowserView`/`WebContentsView` (`WebviewBuilder`) and native `.node` addons are flagged upfront. `setup` installs `SKILL.md` and merges the stdio MCP server into `.mcp.json`.

## Commands

| Command | Purpose | Key flags |
| :--- | :--- | :--- |
| `bye-electron scan [path]` | Static IPC, bridge, API, capability, and risk report | `--write`, `--json` |
| `bye-electron record [path]` | Record live Electron IPC traffic (CJS + ESM) and baseline | `--cmd`, `--timeout`, `--json` |
| `bye-electron scaffold [path]` | Generate `src-tauri/` v2, auto-port standard Rust handlers, write shim | `--frontend-dist`, `--dev-url`, `--toolchain`, `--browser-args`, `--no-autoport`, `--force`, `--dry-run` |
| `bye-electron verify [path]` | Audit stubs/`unsafe`/configs, replay IPC parity, run `cargo check` | `--cargo-check`, `--strict`, `--candidate`, `--runner`, `--ignore-keys` |
| `bye-electron bench [path]` | Run live process-tree benchmark (`--run`) or compare & export SVG | `--run`, `--trials`, `--settle-ms`, `--card`, `--ram-label` |
| `bye-electron setup [path]` | Install `SKILL.md` and merge `.mcp.json` for coding agents | `--global`, `--dry-run` |
| `bye-electron mcp` | Start stdio JSON-RPC 2.0 MCP server (`5` tools) | stdio transport |

## Development & License

Requires Node.js >= 18 (Rust/Cargo only needed when building or running `--cargo-check` on a target repo). Run `npm install && npm run typecheck && npm test`. See [CONTRIBUTING.md](./CONTRIBUTING.md).

Licensed under the [MIT License](./LICENSE). Generated files and ports in your repository are yours.
