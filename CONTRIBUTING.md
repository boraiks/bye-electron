# Contributing to `bye-electron`

Thanks for your interest in contributing to `bye-electron`. Bug reports, real-world Electron repo edge cases, new Electron -> Tauri v2 mappings, and macOS/Linux benchmarks are all very welcome.

## Design Principles

Before opening a PR, please keep these core constraints in mind:

- **Zero runtime dependencies:** `dependencies` in `package.json` stays empty (`{}`). Use built-in Node.js modules only.
- **Deterministic core, zero LLM API keys:** Every CLI command and MCP tool must run locally and deterministically without requiring external API keys.
- **Non-destructive by default:** Commands like `scaffold` and `setup` should never overwrite user files unless `--force` is passed.
- **Honest benchmarks:** Report full process-tree metrics transparently (including WebView child processes).

## Local Development

Requirements: Node.js >= 18 (Node 22.15+ or 24 recommended for ESM `--import` IPC recorder tests).

```bash
git clone https://github.com/boraiks/bye-electron.git
cd bye-electron
npm install
npm run typecheck
npm test
npm pack --dry-run
```

On Windows PowerShell, use `npm.cmd` if PowerShell blocks `npm.ps1`.

### Project Layout

```text
src/
  cli.ts            # CLI argument parsing and command routing
  index.ts          # Public library exports
  scanner/          # Static Electron IPC, preload bridge, API, and risk scanner
  record/           # CJS (--require) and ESM (--import) Electron IPC recorder
  scaffold/         # Tauri v2 project generator, placeholder icons, electron-shim.js
  verify/           # Rust port completeness audit, IPC parity replay, cargo check gate
  bench/            # Electron vs Tauri metric comparison and SVG card renderer
  mcp/              # Zero-dependency stdio JSON-RPC 2.0 MCP server
  commands/         # Command wrappers and terminal formatters
skills/
  bye-electron/     # Bundled SKILL.md for Claude Code / Codex / Cursor / Antigravity
fixtures/
  sample-notes/     # Sample 8-channel Electron app used in automated tests
test/               # node:test suite (zero external test frameworks)
```

## High-Impact Ways to Contribute

1. **Electron API & package mappings:** Add real-world Electron modules or npm packages to `src/scanner/apis.ts` and corresponding Tauri v2 plugins/capabilities to `src/scaffold/tauri.ts`.
2. **Preload & bundler patterns:** Improve extraction in `src/scanner/ipc.ts` and `src/scanner/files.ts` for Electron Forge, Vite, Webpack, or custom `contextBridge` wrappers.
3. **Cross-platform benchmarks:** Run `bye-electron` on real open-source Electron apps (including `jgraph/drawio-desktop`) on **macOS (WKWebView)** or **Linux (WebKitGTK)** and open a PR or issue with your measured results.
4. **Bug reports with minimal repros:** If `scan`, `record`, `scaffold`, or `verify` misbehaves on your Electron repo, share the anonymized structure or a minimal fixture so we can add a regression test.

## Submitting a Pull Request

1. Fork the repo and create a focused branch (`git checkout -b fix/my-fix` or `feat/my-feature`).
2. Add or update unit tests under `test/` covering your change.
3. Ensure `npm run typecheck` and `npm test` both pass with zero errors.
4. Open a concise PR describing the problem, your fix, and how you tested it.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
