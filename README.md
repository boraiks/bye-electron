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

Paste this into your coding agent inside an Electron repository:

```text
Run npx bye-electron setup, then run bye-electron scan . --write, record golden Electron IPC traffic, scaffold src-tauri/, and port each command in src-tauri/src/commands.rs until bye-electron verify . --cargo-check --strict passes.
```

Or run it directly yourself:

```sh
npx bye-electron scan . --write     # static IPC, preload, API, and risk report
npx bye-electron setup              # installs SKILL.md and .mcp.json for coding agents
```

> [!TIP]
> **Agents:** read [`skills/bye-electron/SKILL.md`](./skills/bye-electron/SKILL.md) for the migration sequence, command flags, and verification loop.

## Benchmark: `draw.io Desktop`

Tested end to end against [`jgraph/drawio-desktop`](https://github.com/jgraph/drawio-desktop) v32.7.4 (Electron `^44.9.3`, 4,247-line ESM `src/main/electron.js`, 28 IPC channels including a 24-action `rendererReq` router, and 2,748 webapp files).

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

Measurements are 3-run medians on Windows 11 x64 (`Win32_Process` full process tree at t+6s idle, release binary built with `lto = true`, `opt-level = "s"`, `strip = true`, `panic = "abort"`):

| Metric | Electron 44 (`draw.io` 32.7.4) | Tauri v2 (`draw_io.exe`) | Change |
| :--- | :--- | :--- | :--- |
| App / binary size | 454.8 MB (367.7 MB runtime + 87.1 MB webapp) | 38.2 MB (single `.exe`, all 2,748 assets embedded) | -91.6% (11.9x smaller) |
| Cold window launch | 792 ms (900 / 728 / 792) | 58 ms (78 / 45 / 58) | 13.7x faster (-92.7%) |
| Main host process RAM (WS) | 138.0 MB (`electron.exe` main) | 48.8 MB (`draw_io.exe` Rust host) | -64.6% (2.8x less) |
| Full process tree private RAM | 429.8 MB (4 Chromium procs) | 410.6 MB (Rust + `msedgewebview2.exe` children) | -4.5% |
| IPC & build gate | 28 channels / 24 `rendererReq` actions | 28/28 commands, 3/3 (100%) live boot parity | `VERIFIED` (`cargo check` pass) |

On Windows, Tauri v2 uses Chromium-based Edge WebView2, so full process-tree private RAM stays close to Electron for large webapps while binary footprint, cold startup, and main host RAM drop sharply. On macOS (WKWebView) and Linux (WebKitGTK), renderer RAM avoids Chromium overhead. Smaller apps such as the included [`fixtures/sample-notes`](./fixtures/sample-notes) fixture compile to a 3.98 MB standalone `.exe`.

<details>
<summary>CLI output from <code>bye-electron scan</code> and <code>verify</code> on <code>drawio-desktop</code></summary>

```text
bye-electron scan
================================================================
App          : draw.io (32.7.4) | Electron ^44.9.3
Readiness    : 100/100 (Grade A)
IPC Channels : 28 (rendererReq -> 24 switch sub-actions)
Plugins (8)  : clipboard-manager, dialog, fs, log, opener, shell, store, updater
================================================================

bye-electron verify [VERIFIED]
================================================================
Ported IPC   : 28/28 (100%) implemented | 28/28 registered
IPC Parity   : 3/3 passed (100%) | 0 failed | 0 missing
Cargo Check  : PASSED
================================================================
```

</details>

<sub>`draw.io` is a trademark of JGraph Holdings Ltd / draw.io AG. This benchmark is an independent migration test of the open-source `jgraph/drawio-desktop` repository; no `draw.io` source code or binaries are redistributed here.</sub>

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/how-it-works-dark.svg">
    <img src="./assets/how-it-works-light.svg" width="880" alt="bye-electron pipeline: scan, record, scaffold, port, verify gate loop, and bench">
  </picture>
</p>

**What counts as done.** Behavior and compilation, not guesswork. `record` runs the existing Electron app with `NODE_OPTIONS` hooks (`--require` for CommonJS, plus `--import` for ESM) and saves live IPC calls and process baselines to `.bye-electron/recordings.json`. A port is done when `verify --cargo-check --strict` returns `VERIFIED`: every scanned command is implemented with no remaining `UNIMPLEMENTED`, `todo!()`, `unimplemented!()`, or `panic!("not implemented")` stubs, registered in `tauri::generate_handler!`, `tauri.conf.json` and `capabilities/default.json` validate, `unsafe` blocks are audited, recorded IPC cases match under deep JSON diff, and `cargo check` passes.

**Deterministic Rust lowering.** `scan` never executes your app or requires any LLM API key. It parses main, preload, and renderer files to extract `ipcMain`/`ipcRenderer` channels, `contextBridge` namespaces, multiplexed `switch (args.action)` sub-actions, Electron API to Tauri v2 plugin mappings, required capabilities, and migration blockers. During `scaffold`, standard Electron handlers (`shell.openExternal`, `clipboard`, `app.getPath`/`getVersion`/`getName`/`quit`, window controls, `path.dirname`, and matching multiplexed sub-actions) are lowered deterministically into compiling Rust commands (pass `--no-autoport` to emit stubs only). Domain-specific handlers remain marked `UNIMPLEMENTED` with exact source file and line references for manual or agent-assisted porting.

**Live OS process-tree benchmarking.** `bye-electron bench . --run` launches both the Electron app and the compiled Tauri v2 release binary across `--trials` runs (default 3), walks the full OS process tree (`Win32_Process` on Windows, `ps` on macOS and Linux) including WebView child processes, and reports median main-host RAM, full-tree RAM, binary size, and cold window launch time.

**Bridge without breaking Electron.** `scaffold` writes `electron-shim.js` into `.bye-electron/bridge/` and your detected `frontendDist`. The shim is a no-op under Electron and activates only when `window.__TAURI__` is present. It supports both Promise-based and callback-style preload APIs (`api.request(msg, onOk, onErr)`), `listenOnce`, and strips non-serializable function properties from payload objects before calling `window.__TAURI__.core.invoke`.

**Scope.** Standard Electron desktop apps built around `ipcMain`/`ipcRenderer`, `contextBridge`, dialogs, filesystem I/O, clipboard, shell opener, `electron-store`, logging, WebSockets (`ws` / `socket.io` via `tauri-plugin-websocket`), custom URI protocols (`protocol.handle` via `register_uri_scheme_protocol` scaffolds), menus, and window controls map cleanly. Apps relying heavily on multi-webview `BrowserView`/`WebContentsView` layouts (mapped to Tauri v2 `WebviewBuilder`) or proprietary native C++ N-API (`.node`) addons require manual redesign; `scan` flags these upfront.

**Agents.** `bye-electron setup` installs `SKILL.md` into `.claude/skills/` and `.agents/skills/` and merges the stdio MCP server into `.mcp.json` without clobbering existing entries (pass `--global` for user-level installation). Any MCP client can also run `bye-electron mcp` directly over stdio JSON-RPC 2.0.

## Commands

| Command | Description | Key flags |
| :--- | :--- | :--- |
| `bye-electron scan [path]` | Static IPC, bridge, API, capability, and risk report | `--write`, `--json` |
| `bye-electron record [path]` | Record live Electron IPC traffic (CJS + ESM) and baseline | `--cmd "<cmd>"`, `--timeout <ms>`, `--json` |
| `bye-electron scaffold [path]` | Generate `src-tauri/` v2 workspace, auto-port standard Rust handlers, and write `electron-shim.js` | `--frontend-dist`, `--dev-url`, `--toolchain`, `--browser-args`, `--no-autoport`, `--force`, `--dry-run` |
| `bye-electron verify [path]` | Audit Rust port, stub/`unsafe` checks, config validation, IPC parity replay, and `cargo check` | `--cargo-check`, `--strict`, `--candidate`, `--runner`, `--ignore-keys` |
| `bye-electron bench [path]` | Run live OS process-tree benchmarks (`--run`) or compare recorded metrics and export SVG | `--run`, `--trials`, `--settle-ms`, `--card <file.svg>`, `--ram-label` |
| `bye-electron setup [path]` | Install `SKILL.md` and merge `.mcp.json` for coding agents | `--global`, `--dry-run` |
| `bye-electron mcp` | Start stdio JSON-RPC 2.0 MCP server (`5` tools) | stdio transport |

## Development

```sh
npm install
npm run typecheck
npm test
npm pack --dry-run
```

Requires Node.js >= 18. Rust and Cargo (`rustup`) are only required when compiling or running `--cargo-check` on a target project's `src-tauri/`. See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

## License

Licensed under the [MIT License](./LICENSE). Ports and generated files in your repository are yours.
