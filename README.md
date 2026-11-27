# bye-electron

**Eject Electron. Migrate desktop apps to Tauri v2 piece by piece - with zero LLM API keys, zero runtime dependencies, and verified IPC parity.**

![bye-electron draw.io Desktop Electron to Tauri v2 Benchmark](./assets/bench-drawio.svg)

`bye-electron` is a deterministic CLI, stdio MCP server, and Agent Skill (`SKILL.md`) that analyzes any Electron codebase, records live IPC traffic and runtime baselines, scaffolds a compiling Tauri v2 Rust backend + frontend compatibility bridge, verifies ported command parity, and exports before/after benchmarks.

Bring your own coding agent (Claude Code, Codex, Cursor, Antigravity) or port Rust commands yourself. `bye-electron` handles the static analysis, IPC interception, Tauri v2 scaffolding, verification gate, and benchmarking deterministically - with **0 runtime npm dependencies** and **no API keys required**.

---

## Real-World Migration Proof: `draw.io Desktop` (v32.7.4)

We ran `bye-electron` end to end against real [`jgraph/drawio-desktop`](https://github.com/jgraph/drawio-desktop) (Electron `^44.9.3`, 4,247-line ESM `src/main/electron.js`, 28 IPC channels including a 24-action `rendererReq` multiplexer, and 2,748 bundled webapp assets).

All numbers below are **real 3-trial medians** measured side by side on Windows 11 x64 (`Win32_Process` full process tree at t+6s idle, `cargo build --release` with LTO + `opt-level = "s"` + `strip = true`):

| Metric | Electron 44 (`draw.io` 32.7.4) | Tauri v2 (`draw_io.exe`) | Change |
| :--- | :--- | :--- | :--- |
| **App / Binary Size** | 454.8 MB (367.7 MB runtime + 87.1 MB webapp) | **38.2 MB** (single `.exe` with all 2,748 assets embedded) | **-91.6% (11.9x smaller)** |
| **Cold Launch (Time to Window)** | 792 ms (900 / 728 / 792 ms) | **58 ms** (78 / 45 / 58 ms) | **13.7x faster (-92.7%)** |
| **Main Host Process RAM (Working Set)** | 138.0 MB (`electron.exe` main) | **48.8 MB** (`draw_io.exe` Rust host) | **-64.6% (2.8x less)** |
| **Full Process Tree Private RAM (Windows)** | 429.8 MB (4 Chromium procs) | **410.6 MB** (Rust + Edge WebView2 children) | **-4.5%** |
| **Ported IPC & Live Parity** | 28 channels / 24 `rendererReq` actions | **28/28 commands**, **3/3 (100%) live boot parity** | **VERIFIED (`cargo check` PASS)** |

> **Honest Windows WebView2 Note:** We intentionally measure and report the entire process tree, including every `msedgewebview2.exe` child process on Windows. Because Windows WebView2 is Chromium-based, heavy webviews like `draw.io` use similar renderer private RAM on Windows while cutting app footprint by **91.6%**, cold window launch by **13.7x**, and host process RAM by **64.6%**. On macOS (WKWebView) and Linux (WebKitGTK), renderer memory also drops significantly because no Chromium renderer is spawned. For smaller desktop apps (such as our included [`fixtures/sample-notes`](./fixtures/sample-notes) app), the compiled Tauri v2 release binary is **3.98 MB**.

---

## Quickstart

Run directly via `npx` inside any Electron repository:

```bash
# 1. Scan IPC channels, preload bridges, Electron APIs, risks, and readiness score
npx bye-electron scan . --write

# 2. Record live Electron IPC traffic (CJS + ESM) and cold-launch/RAM baseline
npx bye-electron record . --cmd "npm start" --timeout 12000

# 3. Generate Tauri v2 Cargo.toml, capabilities, Rust command stubs, icons, and electron-shim.js
npx bye-electron scaffold .

# 4. Port each handler in src-tauri/src/commands.rs (manually or with your coding agent)

# 5. Audit command completeness, replay recorded IPC parity, and run cargo check
npx bye-electron verify . --cargo-check --strict

# 6. Compare Electron vs Tauri v2 metrics and export a dark-theme SVG benchmark card
npx bye-electron bench . --card bench.svg
```

### Use with Coding Agents (Claude Code, Codex, Cursor, Antigravity)

Install the bundled `SKILL.md` workflow and register the stdio MCP server in one command:

```bash
npx bye-electron setup
```

`setup` writes `.claude/skills/bye-electron/SKILL.md`, `.agents/skills/bye-electron/SKILL.md`, and merges the `bye-electron` server entry into `.mcp.json` without overwriting existing MCP servers. Pass `--global` to install into your home directory (`~/.claude/skills/` and `~/.agents/skills/`).

Once configured, ask your coding agent:

> "Migrate this Electron app to Tauri v2 using bye-electron, verify 100% IPC parity, and run the benchmark."

---

## What It Actually Generates and Verifies

### 1. `scan` - Static Architecture Map & Readiness Score

`bye-electron scan` parses Electron `main`, `preload`, and `renderer` files in milliseconds (6.5 ms on 4,247-line `drawio-desktop`) to extract:

- Every `ipcMain.handle`, `ipcMain.on`, `ipcRenderer.invoke`, `ipcRenderer.send`, and `ipcRenderer.sendSync` channel
- `contextBridge.exposeInMainWorld` preload namespaces and method bindings
- Multiplexed router sub-actions (for example, all 24 `switch (args.action)` branches inside `draw.io`'s `rendererReq` channel)
- Electron API and npm package mappings (`dialog`, `clipboard`, `shell`, `autoUpdater`, `electron-store`, `electron-log`, `node:fs`, etc.) to official Tauri v2 plugins and least-privilege capabilities
- Accurate risk detection (`@electron/remote`, `nodeIntegration: true`, `contextIsolation: false`, native `.node` addons, `BrowserView`, `sendSync`, distinguishing CSP-only `electron.session` guards from custom protocol handlers)

```text
bye-electron scan
================================================================
App          : draw.io (32.7.4)
Electron     : ^44.9.3
Readiness    : 100/100 (Grade A) - Ideal candidate for fast, piece-by-piece Tauri v2 migration.

IPC Channels (28)
  - app-load-finished -> app_load_finished (send, matched)
  - rendererReq       -> renderer_req      (send, matched) [electron.request] {24 actions: saveFile, writeFile, ...}
  ...
Recommended Tauri v2 Plugins (8)
  tauri-plugin-clipboard-manager, tauri-plugin-dialog, tauri-plugin-fs,
  tauri-plugin-log, tauri-plugin-opener, tauri-plugin-shell,
  tauri-plugin-store, tauri-plugin-updater
================================================================
```

### 2. `record` - Zero-Code-Change CJS + ESM IPC Recorder

`bye-electron record` injects lightweight `NODE_OPTIONS` hooks (`--require` for CommonJS and `--import` + `module.registerHooks` for Node 22.15+/24 ESM projects) to record golden Electron IPC traffic and multi-phase memory/launch baselines into `.bye-electron/recordings.json` without editing the Electron app:

- Deduplicates multiple `ipcMain.on` listeners attached to the same event
- Records `when-ready`, `window-ready`, and settled multi-process `app.getAppMetrics()` baselines
- Cleanly exits Electron after `--timeout <ms>` leaving zero orphan processes

### 3. `scaffold` - Compiling Tauri v2 Skeleton + Drop-In Bridge

`bye-electron scaffold` creates a ready-to-compile `src-tauri/` project without clobbering existing files (unless `--force` is passed):

- `src-tauri/Cargo.toml` with matched official Tauri v2 plugins and size-optimized `[profile.release]` (`lto = true`, `opt-level = "s"`, `strip = true`, `panic = "abort"`)
- `src-tauri/tauri.conf.json` (including valid `plugins.updater` config when `electron-updater` is detected)
- `src-tauri/capabilities/default.json` with exact plugin permissions
- `src-tauri/src/commands.rs` with typed `#[tauri::command]` stubs and `match action` dispatchers for multiplexed channels
- `src-tauri/src/lib.rs`, `src-tauri/src/main.rs`, `src-tauri/build.rs`, `src-tauri/rust-toolchain.toml`, and valid placeholder `icons/icon.png` + `icons/icon.ico`
- `.bye-electron/bridge/electron-shim.js` (also copied into `<frontendDist>/electron-shim.js`), a safe no-op under Electron that activates only when `window.__TAURI__` is present and supports both Promise and callback-style preload APIs (`api.request(msg, onOk, onErr)`), `listenOnce`, and function-property sanitization

### 4. `verify` - Port Audit, Replay Parity & `cargo check` Gate

```text
bye-electron verify [VERIFIED]
================================================================
App          : draw.io
Scaffold     : src-tauri/ found
Ported IPC   : 28/28 (100%) implemented | 28/28 registered
IPC Parity   : 3/3 passed (100%) | 0 failed | 0 missing
Cargo Check  : PASSED
================================================================
```

Pass `--strict` in CI or agent loops to fail with exit code `2` until every command is implemented, registered, passing replay parity, and compiling cleanly under `cargo check`.

### 5. `bench` - Side-by-Side Comparison & SVG Card

Automatically reads `.bye-electron/recordings.json`, `.bye-electron/verify.json`, and the compiled release binary in `src-tauri/target/release/`, or accepts explicit flags (`--electron-ram`, `--tauri-ram`, `--electron-size`, `--tauri-size`, `--electron-launch`, `--tauri-launch`, `--ram-label`, `--card <file.svg>`).

---

## Command Reference

| Command | Purpose | Key Options |
| :--- | :--- | :--- |
| `bye-electron scan [path]` | Static IPC, bridge, API, risk, and readiness analysis | `--write`, `--json` |
| `bye-electron record [path]` | Generate hooks and optionally run Electron to capture golden IPC + baseline | `--cmd "<cmd>"`, `--timeout <ms>`, `--json` |
| `bye-electron scaffold [path]` | Generate `src-tauri/` v2 project, capabilities, icons, and `electron-shim.js` | `--frontend-dist <dir>`, `--dev-url <url>`, `--toolchain <name>`, `--force`, `--dry-run` |
| `bye-electron verify [path]` | Audit Rust commands, config files, IPC parity replay, and `cargo check` | `--cargo-check`, `--strict`, `--candidate <file>`, `--runner "<cmd>"`, `--ignore-keys a,b` |
| `bye-electron bench [path]` | Compare Electron vs Tauri v2 RAM, binary size, and cold launch | `--card <file.svg>`, `--ram-label <text>`, `--electron-*`, `--tauri-*`, `--json` |
| `bye-electron setup [path]` | Install `SKILL.md` and merge `.mcp.json` for coding agents | `--global`, `--dry-run`, `--json` |
| `bye-electron mcp` | Start stdio JSON-RPC 2.0 MCP server (`5` tools) | stdio transport |

### MCP Tools

When started via `bye-electron mcp`, the server exposes five tools over stdio JSON-RPC 2.0 (negotiating MCP protocol versions `2024-11-05`, `2025-03-26`, and `2025-06-18`):

- `bye_electron_scan`
- `bye_electron_record`
- `bye_electron_scaffold`
- `bye_electron_verify`
- `bye_electron_bench`

---

## Scope & Honest Limitations

`bye-electron` is purpose-built for **Electron -> Tauri v2** migrations (unlike generic code-translation wrappers):

- **What maps cleanly:** `ipcMain` / `ipcRenderer` channels, `contextBridge` preloads, native dialogs, filesystem I/O, clipboard, shell/URL opener, notifications, local key-value stores (`electron-store`), logging, tray/menus, window controls, and static/bundled React/Vue/Svelte/Vanilla frontends.
- **What still needs manual engineering:** Apps relying heavily on Electron-specific multi-webview `BrowserView`/`WebContentsView` orchestration, custom Chromium `protocol.handle` streaming pipelines, proprietary native C++ N-API (`.node`) addons without Rust crate equivalents, or deep Node.js main-process libraries. `bye-electron scan` flags every one of these upfront in its readiness score and risk report before you write a line of Rust.

---

## Development

```bash
npm install
npm run typecheck
npm test
npm pack --dry-run
```

Requirements: Node.js >= 18 (Node 22.15+ or 24 recommended for ESM `--import` IPC recording). Rust + Cargo (`rustup`) are required only when compiling or running `--cargo-check` on a target project's `src-tauri/`.

## License

[MIT](./LICENSE)
