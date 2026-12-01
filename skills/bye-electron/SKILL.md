---
name: bye-electron
description: Migrate an Electron desktop app to Tauri v2 piece by piece using deterministic IPC recording, bridge scaffolding, parity replay, and RAM/size/startup benchmarks.
---

# bye-electron Workflow

Always follow the verified migration loop strictly. Never rewrite an Electron app in one shot.

## Available CLI Commands and MCP Tools
- `bye-electron scan . --write` (`bye_electron_scan`) - Static Electron IPC (including constant/enum channels), multiplexed sub-actions, preload bridge, API/native crate mappings, `electron-builder` config, and readiness scan.
- `bye-electron record . --cmd "npm start"` (`bye_electron_record`) - Capture golden IPC recordings (CJS + ESM) and Electron RAM/size/launch baseline.
- `bye-electron scaffold .` (`bye_electron_scaffold`) - Generate `src-tauri/` (Tauri v2, plugins, capabilities, `electron-builder` `appId`/`fileAssociations`, placeholder PNG/ICO icons, `opt-level = "z"` release profile, `tests/bye_electron_replay.rs` harness), deterministically auto-port standard Electron handlers (`shell`, `clipboard`, `app`, window controls, `nativeTheme`, `path.dirname`, pure `fs`, `dialog`, `electron-store`) to Rust, leave custom handlers as `UNIMPLEMENTED` stubs, and write `electron-shim.js`.
- `bye-electron verify . --replay --cargo-check --strict` (`bye_electron_verify`) - Audit Rust command implementation progress (rejecting `UNIMPLEMENTED`, `todo!()`, `unimplemented!()`, and `panic!("not implemented")` stubs, plus counting `unsafe` blocks), validate Tauri configs, run the built-in Rust replay test (`--replay`) for deep-JSON IPC parity, and run `cargo check`.
- `bye-electron bench . --run --card bench.svg` (`bye_electron_bench`) - Launch Electron and the compiled Tauri v2 binary across multiple trials to measure real OS process-tree RAM (including WebView children), binary size, and cold launch medians, exporting an SVG card.

## Step-by-Step Rules
1. Run `scan` first and review `.bye-electron/plan.json` (especially any `HIGH` risks like `nodeIntegration: true` or `@electron/remote`).
2. Run `record` on the working Electron app before editing code so golden `.bye-electron/recordings.json` exists.
3. Run `scaffold` and wire `<script src="./electron-shim.js"></script>` into `index.html` before app scripts.
4. Port IPC channels one by one in `src-tauri/src/commands.rs`, removing `UNIMPLEMENTED:` stubs incrementally.
5. After every ported command (or sub-action batch), run `verify --cargo-check` until all commands are implemented and replay parity reaches 100% (`VERIFIED`).
6. Build `cargo build --release` inside `src-tauri/` and run `bench --card bench.svg` to capture verified before/after numbers.
