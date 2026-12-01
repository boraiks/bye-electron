#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  VERSION,
  benchProject,
  recordProject,
  renderBenchReport,
  renderRecordResult,
  renderScaffoldResult,
  renderScanReport,
  renderSetupResult,
  renderVerifyReport,
  runScan,
  scaffoldProject,
  setupAgents,
  startMcpServer,
  verifyProject,
  writeScanPlan,
} from "./index.js";

const HELP_TEXT = `bye-electron v${VERSION}
Eject Electron. Migrate desktop apps to Tauri v2 with verified IPC and visual parity.

Usage:
  bye-electron <command> [target] [options]

Commands:
  setup [path]        Install SKILL.md and .mcp.json for Claude Code / Codex / Cursor
  scan [path]         Analyze Electron IPC channels, APIs, and Tauri v2 readiness
  record [path]       Record Electron IPC traffic and RAM/size/startup baseline
  scaffold [path]     Generate src-tauri/ v2 scaffold, capabilities, and bridge
  verify [path]       Audit Rust port completeness and replay recorded IPC parity
  bench [path]        Compare Electron vs Tauri RAM, bundle size, and cold launch
  mcp                 Start stdio MCP server for coding agents

Options:
  -h, --help                Show help
  -v, --version             Show version
  --json                    Output JSON report
  -w, --write               Save .bye-electron/plan.json during scan
  --force                   Overwrite existing files during scaffold
  --dry-run                 Preview scaffold or setup without writing files
  --global                  Install agent skills into home directory during setup
  --frontend-dist <dir>     Override Tauri frontendDist path
  --dev-url <url>           Set Tauri devUrl (e.g. http://localhost:5173)
  --toolchain <name>        Pin Rust toolchain in rust-toolchain.toml (default: stable)
  --browser-args <flags>    Set optional WebView2 additionalBrowserArgs in tauri.conf.json
  --no-autoport             Disable deterministic Rust auto-porting during scaffold
  --cmd <command>           Launch command to execute under IPC recorder
  --timeout <ms>            Auto-exit recorded Electron app after <ms> milliseconds
  --candidate <file>        Path to Tauri replay results JSON/JSONL for verify
  --runner <command>        Command that runs Tauri replay before verify
  --ignore-keys <a,b>       Comma-separated JSON keys to ignore during verify
  --replay                  Run Rust IPC replay test (cargo test --test bye_electron_replay)
  --cargo-check             Run cargo check on src-tauri/Cargo.toml during verify
  --strict                  Exit with code 2 unless verify verdict is VERIFIED
  --run                     Launch Electron & Tauri binaries to measure live RAM/launch
  --trials <n>              Number of trials per runtime for bench --run (default: 3)
  --settle-ms <ms>          Idle settle delay before sampling RAM in bench --run (default: 4500)
  --electron-bin <path>     Override Electron executable path for bench --run
  --tauri-bin <path>        Override compiled Tauri binary path for bench --run
  --card <file.svg>         Export shareable SVG benchmark card during bench
  --ram-label <label>       Label for RAM row on benchmark card (default: Idle RAM)
  --electron-ram <MB>       Override Electron idle RAM in MB for bench
  --electron-size <MB>      Override Electron app size in MB for bench
  --electron-launch <ms>    Override Electron cold launch in ms for bench
  --tauri-ram <MB>          Override Tauri idle RAM in MB for bench
  --tauri-size <MB>         Override Tauri app size in MB for bench
  --tauri-launch <ms>       Override Tauri cold launch in ms for bench
`;

const VALUE_FLAGS = new Set([
  "--frontend-dist",
  "--dev-url",
  "--toolchain",
  "--browser-args",
  "--cmd",
  "--timeout",
  "--candidate",
  "--runner",
  "--ignore-keys",
  "--trials",
  "--settle-ms",
  "--electron-bin",
  "--tauri-bin",
  "--card",
  "--ram-label",
  "--electron-ram",
  "--electron-size",
  "--electron-launch",
  "--tauri-ram",
  "--tauri-size",
  "--tauri-launch",
]);

function getFlagValue(args: string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === flag && i + 1 < args.length) {
      return args[i + 1];
    }
    if (token.startsWith(prefix)) {
      return token.slice(prefix.length);
    }
  }
  return undefined;
}

function getNumberFlag(args: string[], flag: string): number | undefined {
  const raw = getFlagValue(args, flag);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function getPositionalTarget(args: string[]): string {
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (VALUE_FLAGS.has(token)) {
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

  if (cmd === "mcp") {
    startMcpServer();
    return 0;
  }

  const rest = args.slice(1);
  const target = getPositionalTarget(rest);
  const asJson = rest.includes("--json");

  if (cmd === "setup") {
    const result = setupAgents({
      targetDir: target,
      global: rest.includes("--global"),
      dryRun: rest.includes("--dry-run"),
    });
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(renderSetupResult(result));
    }
    return 0;
  }

  if (cmd === "scan") {
    if (!existsSync(resolve(target))) {
      process.stderr.write(`Error: target directory not found: ${resolve(target)}\n`);
      return 1;
    }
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
    if (!existsSync(resolve(target))) {
      process.stderr.write(`Error: target directory not found: ${resolve(target)}\n`);
      return 1;
    }
    try {
      const result = scaffoldProject({
        targetDir: target,
        force: rest.includes("--force"),
        dryRun: rest.includes("--dry-run"),
        frontendDist: getFlagValue(rest, "--frontend-dist"),
        devUrl: getFlagValue(rest, "--dev-url"),
        toolchain: getFlagValue(rest, "--toolchain"),
        browserArgs: getFlagValue(rest, "--browser-args"),
        noAutoPort: rest.includes("--no-autoport"),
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
    if (!existsSync(resolve(target))) {
      process.stderr.write(`Error: target directory not found: ${resolve(target)}\n`);
      return 1;
    }
    const command = getFlagValue(rest, "--cmd");
    const result = recordProject({
      targetDir: target,
      prepareOnly: !command,
      command,
      timeoutMs: getNumberFlag(rest, "--timeout"),
    });
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(renderRecordResult(result));
    }
    return result.exitCode && result.exitCode !== 0 ? result.exitCode : 0;
  }

  if (cmd === "verify") {
    if (!existsSync(resolve(target))) {
      process.stderr.write(`Error: target directory not found: ${resolve(target)}\n`);
      return 1;
    }
    const ignoreRaw = getFlagValue(rest, "--ignore-keys");
    const strict = rest.includes("--strict");
    const report = verifyProject({
      targetDir: target,
      candidateFile: getFlagValue(rest, "--candidate"),
      runnerCommand: getFlagValue(rest, "--runner"),
      ignoreKeys: ignoreRaw
        ? ignoreRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      replay: rest.includes("--replay"),
      cargoCheck: rest.includes("--cargo-check"),
      strict,
    });
    if (asJson) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(renderVerifyReport(report));
    }
    if (report.verdict === "FAILED") return 2;
    if (strict && report.verdict !== "VERIFIED") return 2;
    return 0;
  }

  if (cmd === "bench") {
    if (!existsSync(resolve(target))) {
      process.stderr.write(`Error: target directory not found: ${resolve(target)}\n`);
      return 1;
    }
    const report = benchProject({
      targetDir: target,
      cardPath: getFlagValue(rest, "--card"),
      ramLabel: getFlagValue(rest, "--ram-label"),
      run: rest.includes("--run"),
      trials: getNumberFlag(rest, "--trials"),
      settleMs: getNumberFlag(rest, "--settle-ms"),
      electronBin: getFlagValue(rest, "--electron-bin"),
      tauriBin: getFlagValue(rest, "--tauri-bin"),
      electronRamMb: getNumberFlag(rest, "--electron-ram"),
      electronSizeMb: getNumberFlag(rest, "--electron-size"),
      electronLaunchMs: getNumberFlag(rest, "--electron-launch"),
      tauriRamMb: getNumberFlag(rest, "--tauri-ram"),
      tauriSizeMb: getNumberFlag(rest, "--tauri-size"),
      tauriLaunchMs: getNumberFlag(rest, "--tauri-launch"),
    });
    if (asJson) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(renderBenchReport(report));
    }
    return 0;
  }

  process.stderr.write(`Unknown command: ${cmd}\nRun "bye-electron --help" for usage.\n`);
  return 1;
}

process.exitCode = main(process.argv);
