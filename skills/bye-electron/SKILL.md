---
name: bye-electron
description: Migrate an Electron desktop app to Tauri v2 piece by piece using deterministic IPC recording, bridge scaffolding, parity replay, and RAM/size/startup benchmarks.
---

# bye-electron Workflow

Always follow the verified migration loop strictly. Never rewrite the entire app in one shot.

1. Run `bye-electron scan .` first to inspect `main`, `preload`, `ipcMain`, `contextBridge`, Electron APIs, and native Node modules, and generate `.bye-electron/plan.json`.
2. Run `bye-electron record .` against the working Electron app to capture golden IPC recordings and Electron baseline metrics (idle RAM, app size, cold launch).
3. Run `bye-electron scaffold .` to create `src-tauri/` (Tauri v2), `capabilities/default.json`, and the frontend compatibility bridge (`window.electronAPI -> Tauri invoke()`).
4. Port IPC channels one by one into `#[tauri::command]` handlers or official `tauri-plugin-*` crates.
5. After every ported channel, run `bye-electron verify .` to confirm 100% parity against recorded IPC calls before moving to the next channel.
6. Run `bye-electron bench .` once all channels pass to generate the Electron vs Tauri RAM, bundle size, and startup comparison card.
