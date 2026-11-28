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
  <a href="#quickstart">Quickstart</a> &middot;
  <a href="#real-migration-drawio-desktop">Live Proof (draw.io)</a> &middot;
  <a href="#use-with-coding-agents">Claude Code / Codex / Cursor</a> &middot;
  <a href="#commands">Commands</a>
</p>

<table width="100%">
  <tr>
    <td align="center" width="33%">
      <h2>454.8 MB &rarr; 38.2 MB</h2>
      <strong>-91.6% App Size (11.9x smaller)</strong><br />
      <sub>draw.io Desktop v32.7.4 single .exe</sub>
    </td>
    <td align="center" width="33%">
      <h2>792 ms &rarr; 58 ms</h2>
      <strong>13.7x Faster Cold Launch</strong><br />
      <sub>Time to native desktop window</sub>
    </td>
    <td align="center" width="33%">
      <h2>138 MB &rarr; 48.8 MB</h2>
      <strong>-64.6% Host Process RAM</strong><br />
      <sub>Rust host vs Electron main process</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./assets/drawio-launch.gif" alt="draw.io Desktop Electron 44 vs Tauri v2 Cold Launch Race" width="100%" />
</p>

---

## Quickstart

Run directly inside any Electron repo - no install, no API key:

```bash
npx bye-electron scan . --write
npx bye-electron record . --cmd "npm start" --timeout 12000
npx bye-electron scaffold .
# Port handlers in src-tauri/src/commands.rs (manually or with your coding agent)
npx bye-electron verify . --cargo-check --strict
npx bye-electron bench . --card bench.svg
```

<p align="center">
  <img src="./assets/cli-workflow.gif" alt="bye-electron CLI workflow on drawio-desktop" width="840" />
</p>

---

## Real Migration: `draw.io Desktop`

Tested end to end on real [`jgraph/drawio-desktop`](https://github.com/jgraph/drawio-desktop) v32.7.4 (Electron `^44.9.3`, 4,247-line ESM main process, 28 IPC channels including a 24-action `rendererReq` router, and 2,748 webapp assets).

<p align="center">
  <img src="./assets/bench-bars.gif" alt="draw.io Desktop Electron 44 vs Tauri v2 Benchmark" width="760" />
</p>

All numbers are **real 3-run medians** on Windows 11 x64 (`cargo build --release` with LTO + `opt-level = "s"` + `strip = true`):

| Metric | Electron 44 (`draw.io` 32.7.4) | Tauri v2 (`draw_io.exe`) | Change |
| :--- | :--- | :--- | :--- |
| **App / Binary Size** | 454.8 MB (367.7 MB runtime + 87.1 MB webapp) | **38.2 MB** (single `.exe`, all 2,748 assets) | **-91.6% (11.9x smaller)** |
| **Cold Window Launch** | 792 ms (900 / 728 / 792 ms) | **58 ms** (78 / 45 / 58 ms) | **13.7x faster (-92.7%)** |
| **Main Host Process RAM** | 138.0 MB (`electron.exe` main) | **48.8 MB** (`draw_io.exe` Rust host) | **-64.6% (2.8x less)** |
| **Full Process Tree Private RAM** | 429.8 MB (4 Chromium procs) | **410.6 MB** (Rust + Edge WebView2) | **-4.5%** |
| **IPC & Build Gate** | 28 channels / 24 `rendererReq` actions | **28/28 commands**, **3/3 (100%) live parity** | **VERIFIED (`cargo check` PASS)** |

> **Honest Windows WebView2 Note:** We count every `msedgewebview2.exe` child process instead of hiding it. On Windows, WebView2 is Chromium-based so heavy webapps see similar renderer private RAM while cutting binary size (**-91.6%**), cold launch (**13.7x**), and host RAM (**-64.6%**). On macOS (WKWebView) and Linux (WebKitGTK), renderer RAM drops sharply too. Smaller apps like [`fixtures/sample-notes`](./fixtures/sample-notes) compile to a **3.98 MB** standalone `.exe`.
>
> *`draw.io` is a trademark of JGraph Holdings Ltd / draw.io AG. This is an independent migration benchmark of the open-source `jgraph/drawio-desktop` repository; no `draw.io` source code or binaries are redistributed here.*

<details>
<summary>See real <code>bye-electron scan</code> and <code>verify</code> output on <code>drawio-desktop</code></summary>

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

---

## Use with Coding Agents

Plug `bye-electron` into Claude Code, Codex, Cursor, or Antigravity with one command:

```bash
npx bye-electron setup
```

This installs `SKILL.md` into `.claude/skills/` and `.agents/skills/` and merges the stdio MCP server (`bye-electron mcp`) into `.mcp.json` without overwriting existing servers. Pass `--global` to install in your home directory.

Then ask your agent:

> "Use bye-electron to scan this Electron app, scaffold Tauri v2, port all IPC commands to Rust, verify with --cargo-check --strict, and run bench."

**MCP tools exposed (`bye-electron mcp`):** `bye_electron_scan`, `bye_electron_record`, `bye_electron_scaffold`, `bye_electron_verify`, `bye_electron_bench`.

---

## Commands

| Command | What it does | Key flags |
| :--- | :--- | :--- |
| `scan [path]` | Maps `ipcMain`/`ipcRenderer`, `contextBridge`, sub-actions, APIs, and risks | `--write`, `--json` |
| `record [path]` | Hooks CJS + ESM Electron apps (`NODE_OPTIONS`) to record live IPC + baseline | `--cmd "<cmd>"`, `--timeout <ms>` |
| `scaffold [path]` | Creates `src-tauri/` v2, capabilities, release LTO profile, icons, `electron-shim.js` | `--frontend-dist`, `--toolchain`, `--force`, `--dry-run` |
| `verify [path]` | Audits Rust commands, config files, recorded IPC parity, and `cargo check` | `--cargo-check`, `--strict`, `--candidate`, `--ignore-keys` |
| `bench [path]` | Compares Electron vs Tauri v2 metrics and exports an SVG benchmark card | `--card <file.svg>`, `--ram-label`, `--electron-*`, `--tauri-*` |
| `setup [path]` | Installs `SKILL.md` and merges `.mcp.json` for coding agents | `--global`, `--dry-run` |
| `mcp` | Starts stdio JSON-RPC 2.0 MCP server (`5` tools) | stdio transport |

---

## Honest Scope

- **Works out of the box:** `ipcMain`/`ipcRenderer`, `contextBridge` (Promise and callback APIs), dialogs, filesystem, clipboard, shell/URL opener, notifications, `electron-store`, logging, menus/tray, window controls, and React/Vue/Svelte/Vanilla frontends.
- **Needs manual redesign:** Multi-webview `BrowserView`/`WebContentsView` layouts, custom Chromium `protocol.handle` streaming, proprietary C++ N-API (`.node`) addons without Rust crate equivalents. `bye-electron scan` flags these upfront.

---

## Development & Contributing

```bash
npm install
npm run typecheck
npm test
npm pack --dry-run
```

Requires Node.js >= 18 (Node 22.15+ or 24 for ESM IPC recording). Rust + Cargo are only needed when running `--cargo-check` or compiling a target app's `src-tauri/`.

Contributions are welcome - see [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
