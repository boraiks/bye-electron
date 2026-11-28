import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  benchProject,
  scaffoldProject,
  setupAgents,
  verifyProject,
} from "../dist/index.js";

const cliPath = resolve("dist/cli.js");

test("verify tracks Rust port progress from IN_PROGRESS -> VERIFIED and catches parity diffs", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-verify-"));
  try {
    cpSync(resolve("fixtures/sample-notes"), dir, { recursive: true });
    scaffoldProject({ targetDir: dir });

    // Before manually porting remaining domain stubs: 2/8 standard handlers auto-ported -> IN_PROGRESS
    const initial = verifyProject({ targetDir: dir });
    assert.equal(initial.rustScaffoldPresent, true);
    assert.equal(initial.configChecks.tauriConfValid, true);
    assert.equal(initial.configChecks.capabilitiesValid, true);
    assert.equal(initial.configChecks.shimWiredInHtml, false);
    assert.equal(initial.portProgress.totalCommands, 8);
    assert.equal(initial.portProgress.implementedCommands, 2);
    assert.equal(initial.portProgress.autoPortedCommands, 2);
    assert.equal(initial.portProgress.unsafeBlockCount, 0);
    assert.equal(initial.verdict, "IN_PROGRESS");

    // Simulate all 8 Rust commands ported cleanly (removing UNIMPLEMENTED stubs)
    const cmdPath = join(dir, "src-tauri", "src", "commands.rs");
    const portedRust = readFileSync(cmdPath, "utf8").replace(
      /Err\("UNIMPLEMENTED:[^"]+"\.to_string\(\)\)/g,
      "Ok(json!({ \"ok\": true }))"
    );
    writeFileSync(cmdPath, portedRust, "utf8");

    // Write golden recordings + matching candidate replay results
    const byeDir = join(dir, ".bye-electron");
    mkdirSync(byeDir, { recursive: true });
    writeFileSync(
      join(byeDir, "recordings.json"),
      JSON.stringify({
        schemaVersion: "0.1",
        appName: "sample-notes",
        targetDir: dir,
        generatedAt: new Date().toISOString(),
        baseline: {
          platform: "win32",
          arch: "x64",
          capturedAt: new Date().toISOString(),
          coldLaunchMs: 2800,
          idleRamMb: 642,
          processCount: 4,
          electronRuntimeDiskMb: 248,
          notes: [],
        },
        calls: [
          {
            seq: 1,
            ts: "2026-11-28T00:00:00Z",
            kind: "invoke",
            channel: "notes:save",
            rustCommand: "notes_save",
            args: [{ name: "a.md", content: "hello" }],
            result: { ok: true, name: "a.md", ts: 100 },
            durationMs: 4,
          },
          {
            seq: 2,
            ts: "2026-11-28T00:00:01Z",
            kind: "invoke",
            channel: "notes:list",
            rustCommand: "notes_list",
            args: [],
            result: ["a.md"],
            durationMs: 2,
          },
        ],
        channelSummary: { "notes:save": 1, "notes:list": 1 },
      })
    );

    // Matching candidate (even with different volatile 'ts' key)
    writeFileSync(
      join(byeDir, "tauri-results.jsonl"),
      [
        JSON.stringify({ seq: 1, channel: "notes:save", result: { ok: true, name: "a.md", ts: 999 }, durationMs: 1 }),
        JSON.stringify({ seq: 2, channel: "notes:list", result: ["a.md"], durationMs: 1 }),
      ].join("\n") + "\n"
    );

    const verified = verifyProject({ targetDir: dir });
    assert.equal(verified.portProgress.implementedCommands, 8);
    assert.equal(verified.portProgress.percentImplemented, 100);
    assert.equal(verified.replay.passed, 2);
    assert.equal(verified.replay.failed, 0);
    assert.equal(verified.replay.parityPercent, 100);
    assert.equal(verified.verdict, "VERIFIED");

    // Introduce a subtle mismatch and confirm FAILED + CLI exit code 2
    writeFileSync(
      join(byeDir, "tauri-results.jsonl"),
      [
        JSON.stringify({ seq: 1, channel: "notes:save", result: { ok: true, name: "wrong.md" }, durationMs: 1 }),
        JSON.stringify({ seq: 2, channel: "notes:list", result: ["a.md"], durationMs: 1 }),
      ].join("\n") + "\n"
    );

    const failed = verifyProject({ targetDir: dir });
    assert.equal(failed.verdict, "FAILED");
    assert.equal(failed.replay.failed, 1);
    assert.equal(failed.replay.cases[0].diffs[0].path, "$.result.name");

    const cliRes = spawnSync(process.execPath, [cliPath, "verify", dir, "--strict"], {
      encoding: "utf8",
    });
    assert.equal(cliRes.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bench computes deltas/speedup and exports valid SVG benchmark card", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-bench-"));
  try {
    cpSync(resolve("fixtures/sample-notes"), dir, { recursive: true });

    const report = benchProject({
      targetDir: dir,
      cardPath: "bench-card.svg",
      electronRamMb: 642,
      tauriRamMb: 58,
      electronSizeMb: 248,
      tauriSizeMb: 11.4,
      electronLaunchMs: 2800,
      tauriLaunchMs: 240,
    });

    assert.equal(report.appName, "sample-notes");
    assert.equal(report.idleRam.deltaPercent, -91);
    assert.equal(report.appSize.deltaPercent, -95.4);
    assert.equal(report.coldLaunch.speedup, 11.7);
    assert.ok(report.cardPath && existsSync(report.cardPath));

    const svg = readFileSync(report.cardPath, "utf8");
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /sample-notes/);
    assert.match(svg, /11\.7x faster/);
    assert.match(svg, /-91%/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("setup installs agent skills and merges .mcp.json without clobbering existing servers", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-setup-"));
  try {
    writeFileSync(
      join(dir, ".mcp.json"),
      JSON.stringify({ mcpServers: { existing: { command: "echo" } } }, null, 2)
    );

    const res = setupAgents({ targetDir: dir });
    assert.equal(res.scope, "project");
    assert.equal(
      existsSync(join(dir, ".claude", "skills", "bye-electron", "SKILL.md")),
      true
    );
    assert.equal(
      existsSync(join(dir, ".agents", "skills", "bye-electron", "SKILL.md")),
      true
    );

    const mcp = JSON.parse(readFileSync(join(dir, ".mcp.json"), "utf8"));
    assert.deepEqual(mcp.mcpServers.existing, { command: "echo" });
    assert.deepEqual(mcp.mcpServers["bye-electron"], {
      command: "npx",
      args: ["-y", "bye-electron", "mcp"],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp stdio server handles initialize, tools/list, and tools/call live", () => {
  const fixtureDir = resolve("fixtures/sample-notes");
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "bye_electron_scan", arguments: { targetDir: fixtureDir } },
    },
  ];

  const proc = spawnSync(process.execPath, [cliPath, "mcp"], {
    input: requests.map((r) => JSON.stringify(r)).join("\n") + "\n",
    encoding: "utf8",
  });

  assert.equal(proc.status, 0);
  const responses = proc.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));

  // Notification produces no response -> exactly 3 responses
  assert.equal(responses.length, 3);
  assert.equal(responses[0].id, 1);
  assert.equal(responses[0].result.protocolVersion, "2025-03-26");
  assert.equal(responses[0].result.serverInfo.name, "bye-electron");

  assert.equal(responses[1].id, 2);
  const toolNames = responses[1].result.tools.map((t) => t.name);
  assert.deepEqual(toolNames, [
    "bye_electron_scan",
    "bye_electron_scaffold",
    "bye_electron_record",
    "bye_electron_verify",
    "bye_electron_bench",
  ]);

  assert.equal(responses[2].id, 3);
  const scanPayload = JSON.parse(responses[2].result.content[0].text);
  assert.equal(scanPayload.report.project.appName, "sample-notes");
  assert.equal(scanPayload.report.readiness.score, 100);
});
