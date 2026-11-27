#!/usr/bin/env node
import {
  VERSION,
  recordProject,
  renderRecordResult,
  renderScaffoldResult,
  renderScanReport,
  runScan,
  scaffoldProject,
  writeScanPlan,
} from "./index.js";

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
  -h, --help                Show help
  -v, --version             Show version
  --json                    Output JSON report
  -w, --write               Save .bye-electron/plan.json during scan
  --force                   Overwrite existing files during scaffold
  --dry-run                 Preview scaffold without writing files
  --frontend-dist <dir>     Override Tauri frontendDist path
  --dev-url <url>           Set Tauri devUrl (e.g. http://localhost:5173)
  --cmd <command>           Launch command to execute under IPC recorder
`;

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

function getPositionalTarget(args: string[]): string {
  const valueFlags = new Set(["--frontend-dist", "--dev-url", "--cmd"]);
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (valueFlags.has(token)) {
      i++;
      continue;
    }
    if (!token.startsWith("-")) {
      return token;
    }
  }
  return ".";
}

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

  const rest = args.slice(1);
  const target = getPositionalTarget(rest);
  const asJson = rest.includes("--json");

  if (cmd === "scan") {
    const shouldWrite = rest.includes("--write") || rest.includes("-w");
    const report = runScan(target);
    const planPath = shouldWrite ? writeScanPlan(report.project.targetDir, report) : null;

    if (asJson) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(renderScanReport(report, planPath));
    }
    return 0;
  }

  if (cmd === "scaffold") {
    try {
      const result = scaffoldProject({
        targetDir: target,
        force: rest.includes("--force"),
        dryRun: rest.includes("--dry-run"),
        frontendDist: getFlagValue(rest, "--frontend-dist"),
        devUrl: getFlagValue(rest, "--dev-url"),
      });
      if (asJson) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } else {
        process.stdout.write(renderScaffoldResult(result));
      }
      return 0;
    } catch (err) {
      process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }

  if (cmd === "record") {
    const command = getFlagValue(rest, "--cmd");
    const result = recordProject({
      targetDir: target,
      prepareOnly: !command,
      command,
    });
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(renderRecordResult(result));
    }
    return result.exitCode && result.exitCode !== 0 ? result.exitCode : 0;
  }

  const planned = new Set(["setup", "verify", "bench", "mcp"]);
  if (planned.has(cmd)) {
    process.stdout.write(`bye-electron ${cmd}: not implemented yet (coming in Phase 3).\n`);
    return 0;
  }

  process.stderr.write(`Unknown command: ${cmd}\nRun "bye-electron --help" for usage.\n`);
  return 1;
}

process.exitCode = main(process.argv);
