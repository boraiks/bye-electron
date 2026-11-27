# bye-electron

Eject Electron. Migrate desktop apps to Tauri v2 piece by piece with recorded IPC and visual parity verification.

`bye-electron` is a zero-LLM-API, deterministic CLI, MCP server, and Agent Skill harness for coding agents (Claude Code, Codex, Cursor, Antigravity). It scans your Electron codebase, records real IPC calls and resource baselines, scaffolds a Tauri v2 bridge so your existing frontend keeps running, and verifies every migrated Rust command against recorded outputs.

## Commands

```bash
# Install agent skill and MCP config for Claude Code / Codex / Cursor
npx bye-electron setup

# Analyze an Electron repository without executing code
npx bye-electron scan .

# Record IPC traffic, UI snapshots, and Electron RAM/size/startup baseline
npx bye-electron record .

# Generate src-tauri/ v2 scaffold, capabilities, and frontend compatibility bridge
npx bye-electron scaffold .

# Replay recorded IPC calls against Tauri commands and check visual parity
npx bye-electron verify .

# Compare Electron vs Tauri idle RAM, bundle size, and cold launch speed
npx bye-electron bench .
```

## Development

```bash
npm install
npm run test
node dist/cli.js --help
```

## Disclaimer

`bye-electron` is an independent open-source project and is not affiliated with Electron, OpenJS Foundation, or The Tauri Programme.

## License

MIT
