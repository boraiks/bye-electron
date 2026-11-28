<p align="center">
  <img src="./assets/bye-electron-banner.png" alt="bye-electron" width="100%" />
</p>

<p align="center">
  <strong>Eject Electron. Migrate desktop apps to Tauri v2 piece by piece - zero LLM API keys, zero runtime dependencies, verified IPC parity.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/runtime%20deps-0-10b981?style=flat-square" alt="Zero Runtime Dependencies" />
  <img src="https://img.shields.io/badge/target-Tauri%20v2-24c8db?style=flat-square" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/MCP-stdio%20JSON--RPC%202.0-f59e0b?style=flat-square" alt="MCP Server" />
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square" alt="Node >= 18" />
  <img src="https://img.shields.io/badge/license-MIT-64748b?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <a href="#real-world-proof-drawio-desktop-v3274">Live Proof (draw.io)</a> &middot;
  <a href="#30-second-quickstart">Quickstart</a> &middot;
  <a href="#coding-agent-integration-mcp--skillmd">Claude Code / Codex / Cursor</a> &middot;
  <a href="#command-reference">CLI Reference</a>
</p>

<p align="center">
  <img src="./assets/drawio-launch.gif" alt="draw.io Desktop Electron 44 vs Tauri v2 Cold Launch Race" width="100%" />
</p>

---

## Why `bye-electron`?

Migrating a real Electron desktop app to Tauri v2 usually dies in the same places: hidden `ipcMain` channels, `contextBridge` preload contracts, Electron-specific plugins, and no way to prove the Rust port actually matches the Electron app's behavior.

`bye-electron` is a **deterministic CLI, stdio MCP server, and Agent Skill (`SKILL.md`)** built specifically for Electron -> Tauri v2 migrations:

- **Zero LLM API keys:** Runs locally and plugs directly into your existing coding agent (Claude Code, Codex, Cursor, Antigravity) - or works standalone if you port Rust handlers by hand.
- **Zero runtime dependencies:** `dependencies: {}` in `package.json`. Installs and runs via `npx bye-electron` in seconds.
- **Piece-by-piece, never a blind rewrite:** Scans IPC contracts, records golden live Electron traffic (CJS + ESM), scaffolds a compiling `src-tauri/` v2 workspace + safe `electron-shim.js` bridge, verifies command completeness + IPC parity + `cargo check`, and exports before/after benchmarks.

---

## Real-World Proof: `draw.io Desktop` (v32.7.4)

We ran `bye-electron` end to end against real [`jgraph/drawio-desktop`](https://github.com/jgraph/drawio-desktop) (Electron `^44.9.3`, 4,247-line ESM `src/main/electron.js`, 28 IPC channels including a 24-action `rendererReq` router, and 2,748 bundled webapp assets).

All numbers below are **real 3-trial medians** measured side by side on Windows 11 x64 (`Win32_Process` full process tree at t+6s idle, `cargo build --release` with LTO + `opt-level = "s"` + `strip = true`):

| Metric | Electron 44 (`draw.io` 32.7.4) | Tauri v2 (`draw_io.exe`) | Change |
| :--- | :--- | :--- | :--- |
| **App / Binary Size** | 454.8 MB (367.7 MB runtime + 87.1 MB webapp) | **38.2 MB** (single `.exe`, all 2,748 assets embedded) | **-91.6% (11.9x smaller)** |
| **Cold Launch (Time to Window)** | 792 ms (900 / 728 / 792 ms) | **58 ms** (78 / 45 / 58 ms) | **13.7x faster (-92.7%)** |
| **Main Host Process RAM (Working Set)** | 138.0 MB (`electron.exe` main) | **48.8 MB** (`draw_io.exe` Rust host) | **-64.6% (2.8x less)** |
| **Full Process Tree Private RAM (Windows)** | 429.8 MB (4 Chromium procs) | **410.6 MB** (Rust + Edge WebView2 children) | **-4.5%** |
| **IPC Port & Live Boot Parity** | 28 channels / 24 `rendererReq` actions | **28/28 commands**, **3/3 (100%) live parity** | **VERIFIED (`cargo check` PASS)** |

<p align="center">
  <img src="./assets/bench-drawio.svg" alt="bye-electron draw.io Benchmark Card" width="680" />
</p>

> **Honest Windows WebView2 Note:** We intentionally measure and disclose the entire process tree, including every `msedgewebview2.exe` child process on Windows. Because Windows WebView2 is Chromium-based, heavy webviews like `draw.io` use similar renderer private RAM on Windows while cutting app footprint by **91.6%**, cold window launch by **13.7x**, and host process RAM by **64.6%**. On macOS (WKWebView) and Linux (WebKitGTK), renderer memory drops sharply too because no Chromium renderer is spawned. For smaller desktop apps (such as our included [`fixtures/sample-notes`](./fixtures/sample-notes) app), the compiled Tauri v2 release binary is **3.98 MB**.

---

## 30-Second Quickstart

Run directly inside any Electron repository:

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

# 6. Compare Electron vs Tauri v2 metrics and export a shareable SVG benchmark card
npx bye-electron bench . --card bench.svg
```

---

## Coding Agent Integration (MCP + `SKILL.md`)

Install the migration skill and register the stdio MCP server in one command:

```bash
npx bye-electron setup
```

`setup` writes `.claude/skills/bye-electron/SKILL.md`, `.agents/skills/bye-electron/SKILL.md`, and merges the `bye-electron` server into `.mcp.json` without overwriting existing entries. Pass `--global` to install skills into your home directory.

Then prompt Claude Code, Codex, Cursor, or Antigravity:

> "Use bye-electron to scan this Electron app, scaffold Tauri v2, port all IPC commands to Rust in src-tauri/src/commands.rs, verify with --cargo-check --strict, and generate bench.svg."

### Exposed MCP Tools (`bye-electron mcp`)

Communicates over stdio JSON-RPC 2.0 (negotiating protocol versions `2024-11-05`, `2025-03-26`, and `2025-06-18`):

| Tool | Description |
| :--- | :--- |
| `bye_electron_scan` | Static IPC, preload bridge, Electron API, risk, and readiness analysis |
| `bye_electron_record` | Generate CJS/ESM `NODE_OPTIONS` hooks and record live golden IPC + baseline |
| `bye_electron_scaffold` | Create compiling `src-tauri/` v2 skeleton, capabilities, icons, and `electron-shim.js` |
| `bye_electron_verify` | Audit Rust commands, config files, IPC parity replay, and `cargo check` |
| `bye_electron_bench` | Compare Electron vs Tauri v2 metrics and export an SVG benchmark card |

---

## Inside the 5-Stage Pipeline

### 1. `scan` - Static Architecture Map & Readiness Score

Analyzes `main`, `preload`, and `renderer` files in milliseconds (6.5 ms on 4,247-line `drawio-desktop`) to map every `ipcMain`/`ipcRenderer` channel, `contextBridge` namespace, multiplexed `switch (args.action)` sub-actions, Electron APIs, npm packages, and migration risks (`@electron/remote`, `nodeIntegration`, `contextIsolation: false`, native `.node` addons, `BrowserView`, `sendSync`).

<details>
<summary>Real <code>bye-electron scan</code> output on <code>jgraph/drawio-desktop</code></summary>

```text
bye-electron scan
================================================================
App          : draw.io (32.7.4)
Electron     : ^44.9.3
Stack        : Vanilla HTML/JS | None / Static | npm
Readiness    : 100/100 (Grade A) - Ideal candidate for fast, piece-by-piece Tauri v2 migration.

Preload Bridge Bindings (6)
  - window.electron.request             -> "rendererReq" (send)
  - window.electron.registerMsgListener -> <dynamic channel> (on dispatcher)
  - window.electron.sendMessage         -> <dynamic channel> (send dispatcher)
  - window.electron.listenOnce          -> <dynamic channel> (once dispatcher)
  - window.process.type                 (value)
  - window.process.versions             (value)

IPC Channels (28)
  - app-load-finished -> app_load_finished (send, matched)
  - rendererReq       -> renderer_req      (send, matched) [electron.request] {24 actions: saveFile, writeFile, saveDraft, ...}
  ...

Recommended Tauri v2 Plugins (8)
  tauri-plugin-clipboard-manager, tauri-plugin-dialog, tauri-plugin-fs,
  tauri-plugin-log, tauri-plugin-opener, tauri-plugin-shell,
  tauri-plugin-store, tauri-plugin-updater
================================================================
```

</details>

### 2. `record` - Zero-Code-Change CJS + ESM IPC Recorder

Injects lightweight `NODE_OPTIONS` hooks (`--require` for CommonJS and `--import` + `module.registerHooks` for Node 22.15+/24 ESM apps) to capture golden IPC calls and multi-phase `app.getAppMetrics()` baselines into `.bye-electron/recordings.json` without modifying the Electron app:

- Deduplicates multiple `ipcMain.on` listeners registered on the same event
- Captures `when-ready`, `window-ready`, and settled multi-process RAM baselines
- Auto-exits cleanly after `--timeout <ms>` leaving zero orphan processes

### 3. `scaffold` - Compiling Tauri v2 Project + Drop-In Frontend Bridge

Generates a non-destructive `src-tauri/` workspace ready for `cargo check` and `cargo build --release`:

- `src-tauri/Cargo.toml` with matched official Tauri v2 plugins and size-optimized `[profile.release]` (`lto = true`, `opt-level = "s"`, `strip = true`, `panic = "abort"`)
- `src-tauri/tauri.conf.json` (including valid `plugins.updater` defaults when `electron-updater` is detected)
- `src-tauri/capabilities/default.json` with least-privilege plugin permissions
- `src-tauri/src/commands.rs` with typed `#[tauri::command]` stubs and `match action` arms for multiplexed channels
- Valid placeholder `src-tauri/icons/icon.png` and `src-tauri/icons/icon.ico`
- `.bye-electron/bridge/electron-shim.js` (also copied to `<frontendDist>/electron-shim.js`): safe no-op under Electron, activates only under `window.__TAURI__`, supports both Promise and callback preload APIs (`api.request(msg, onOk, onErr)`), `listenOnce`, and strips non-serializable function properties from payloads

### 4. `verify` - Completion Audit, Replay Parity & `cargo check` Gate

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

Use `--strict` in CI or coding-agent loops to fail with exit code `2` until every command is implemented, registered, passing replay parity, and compiling cleanly.

### 5. `bench` - Side-by-Side Metrics & SVG Card

Reads `.bye-electron/recordings.json`, `.bye-electron/verify.json`, and the compiled release binary under `src-tauri/target/release/`, or accepts explicit metric flags (`--electron-ram`, `--tauri-ram`, `--electron-size`, `--tauri-size`, `--electron-launch`, `--tauri-launch`, `--ram-label`, `--card <file.svg>`).

---

## Command Reference

| Command | Purpose | Key Options |
| :--- | :--- | :--- |
| `bye-electron scan [path]` | Static IPC, bridge, API, risk, and readiness analysis | `--write`, `--json` |
| `bye-electron record [path]` | Prepare hooks and record live Electron IPC + baseline | `--cmd "<cmd>"`, `--timeout <ms>`, `--json` |
| `bye-electron scaffold [path]` | Generate `src-tauri/` v2 project, icons, and `electron-shim.js` | `--frontend-dist <dir>`, `--dev-url <url>`, `--toolchain <name>`, `--force`, `--dry-run` |
| `bye-electron verify [path]` | Audit Rust port, config checks, IPC parity, and `cargo check` | `--cargo-check`, `--strict`, `--candidate <file>`, `--runner "<cmd>"`, `--ignore-keys a,b` |
| `bye-electron bench [path]` | Compare Electron vs Tauri v2 RAM, size, and cold launch | `--card <file.svg>`, `--ram-label <text>`, `--electron-*`, `--tauri-*`, `--json` |
| `bye-electron setup [path]` | Install `SKILL.md` and merge `.mcp.json` for coding agents | `--global`, `--dry-run`, `--json` |
| `bye-electron mcp` | Start stdio JSON-RPC 2.0 MCP server (5 tools) | stdio transport |

---

## Scope & Honest Limitations

- **Great fit:** Electron apps using `ipcMain`/`ipcRenderer`, `contextBridge`, native dialogs, filesystem I/O, clipboard, shell/URL opener, notifications, `electron-store`, logging, tray/menus, window controls, and React/Vue/Svelte/Vanilla frontends.
- **Requires manual Rust/Web redesign:** Apps built around Electron-specific multi-webview `BrowserView`/`WebContentsView` layouts, complex Chromium `protocol.handle` media streaming, proprietary C++ N-API (`.node`) addons without Rust equivalents, or heavy Node-only main-process dependencies. `bye-electron scan` flags these upfront before you start porting.

---

## Development

```bash
npm install
npm run typecheck
npm test
npm pack --dry-run
```

Requirements: Node.js >= 18 (Node 22.15+ or 24 recommended for ESM `--import` IPC recording). Rust + Cargo (`rustup`) are required only when compiling or running `--cargo-check` on a migrated project's `src-tauri/`.

Contributions are welcome - see [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, design rules, and high-impact areas (new Electron API mappings, Electron Forge/Vite patterns, and macOS/Linux benchmarks).

## License

[MIT](./LICENSE)
