#!/usr/bin/env node
import { VERSION, runScan } from "./index.js";

const HELP_TEXT = `bye-electron v${VERSION}
Eject Electron. Migrate desktop apps to Tauri v2 with verified IPC and visual parity.

Usage:
  bye-electron <command> [target] [options]

Commands:
  setup               Install SKILL.md and MCP server config for coding agents
  scan [path]         Analyze Electron IPC channels, APIs, and Tauri v2 readiness
  record [path]       Record Electron IPC traffic and RAM/size/startup baseline
  scaffold [path]     Generate src-tauri/ v2 scaffold, capabilities, and bridge
  verify [path]       Replay recorded IPC calls against Tauri and check parity
  bench [path]        Compare Electron vs Tauri RAM, bundle size, and cold launch
  mcp                 Start stdio MCP server for Claude Code / Codex / Cursor

Options:
  -h, --help          Show help
  -v, --version       Show version
  --json              Output JSON where supported
`;

function main(argv: string[]): number {
  const args = argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  if (cmd === "-v" || cmd === "--version") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  if (cmd === "scan") {
    const target = args[1] && !args[1].startsWith("-") ? args[1] : ".";
    const asJson = args.includes("--json");
    const report = runScan(target);
    if (asJson) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(
        `bye-electron scan: ${report.targetDir}\n` +
          `  package.json : ${report.hasPackageJson ? "found" : "missing"}\n` +
          `  app          : ${report.appName ?? "unknown"}\n` +
          `  electron     : ${report.electronVersion ?? "not detected"}\n` +
          `  status       : ${report.status}\n`
      );
    }
    return 0;
  }

  const planned = new Set(["setup", "record", "scaffold", "verify", "bench", "mcp"]);
  if (planned.has(cmd)) {
    process.stdout.write(`bye-electron ${cmd}: not implemented yet (v0.1 skeleton).\n`);
    return 0;
  }

  process.stderr.write(`Unknown command: ${cmd}\nRun "bye-electron --help" for usage.\n`);
  return 1;
}

process.exitCode = main(process.argv);
