import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RecordingBundle } from "../record/types.js";
import { buildReplayTestRs, REPLAY_HARNESS_MARKER } from "../scaffold/replay.js";
import { toCrateName } from "../scaffold/tauri.js";
import { analyzeProject } from "../scanner/analyze.js";
import type { ScanReport } from "../scanner/types.js";
import type {
  CommandAuditItem,
  ParityDiff,
  ReplayCaseResult,
  VerifyOptions,
  VerifyReport,
} from "./types.js";

const DEFAULT_IGNORE_KEYS = new Set(["ts", "timestamp", "durationMs", "reqId"]);

export function deepDiff(
  expected: unknown,
  actual: unknown,
  ignoreKeys: Set<string>,
  path = "$"
): ParityDiff[] {
  if (Object.is(expected, actual)) {
    return [];
  }

  if (
    expected === null ||
    actual === null ||
    typeof expected !== "object" ||
    typeof actual !== "object"
  ) {
    return [{ path, expected, actual }];
  }

  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      return [{ path, expected, actual }];
    }
    const diffs: ParityDiff[] = [];
    const maxLen = Math.max(expected.length, actual.length);
    for (let i = 0; i < maxLen; i++) {
      if (i >= expected.length) {
        diffs.push({ path: `${path}[${i}]`, expected: undefined, actual: actual[i] });
      } else if (i >= actual.length) {
        diffs.push({ path: `${path}[${i}]`, expected: expected[i], actual: undefined });
      } else {
        diffs.push(...deepDiff(expected[i], actual[i], ignoreKeys, `${path}[${i}]`));
      }
    }
    return diffs;
  }

  const expObj = expected as Record<string, unknown>;
  const actObj = actual as Record<string, unknown>;
  const keys = new Set([...Object.keys(expObj), ...Object.keys(actObj)]);
  const diffs: ParityDiff[] = [];

  for (const key of [...keys].sort()) {
    if (ignoreKeys.has(key)) continue;
    const childPath = `${path}.${key}`;
    if (!Object.prototype.hasOwnProperty.call(expObj, key)) {
      diffs.push({ path: childPath, expected: undefined, actual: actObj[key] });
    } else if (!Object.prototype.hasOwnProperty.call(actObj, key)) {
      diffs.push({ path: childPath, expected: expObj[key], actual: undefined });
    } else {
      diffs.push(...deepDiff(expObj[key], actObj[key], ignoreKeys, childPath));
    }
  }
  return diffs;
}

function loadPlanOrScan(rootDir: string): ScanReport {
  const planPath = resolve(rootDir, ".bye-electron", "plan.json");
  if (existsSync(planPath)) {
    try {
      return JSON.parse(readFileSync(planPath, "utf8")) as ScanReport;
    } catch {
      // fall back to fresh scan
    }
  }
  return analyzeProject(rootDir);
}

function extractRustFnBody(source: string, fnName: string): string | null {
  const fnRe = new RegExp(`\\bfn\\s+${fnName}\\s*(?:<[^>]*>)?\\s*\\(`);
  const match = source.match(fnRe);
  if (!match || match.index === undefined) return null;
  const openBrace = source.indexOf("{", match.index + match[0].length);
  if (openBrace === -1) return null;

  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(openBrace, i + 1);
    }
  }
  return null;
}

function readAllRustSources(srcDir: string): string {
  if (!existsSync(srcDir)) return "";
  const chunks: string[] = [];
  const stack = [srcDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith(".rs")) {
        try {
          chunks.push(readFileSync(full, "utf8"));
        } catch {
          // ignore unreadable files
        }
      }
    }
  }
  return chunks.join("\n");
}

function auditRustPort(rootDir: string, plan: ScanReport): {
  rustScaffoldPresent: boolean;
  unsafeBlockCount: number;
  commands: CommandAuditItem[];
} {
  const rustSrcDir = resolve(rootDir, "src-tauri", "src");
  const commandsPath = resolve(rustSrcDir, "commands.rs");
  const libPath = resolve(rustSrcDir, "lib.rs");

  const rustScaffoldPresent = existsSync(commandsPath) || existsSync(libPath);
  const combinedRust = readAllRustSources(rustSrcDir);
  const unsafeBlockCount = (combinedRust.match(/\bunsafe\s*\{/g) ?? []).length;

  const handlerMatch = combinedRust.match(/generate_handler!\s*\[([\s\S]*?)\]/);
  const handlerBlock = handlerMatch ? handlerMatch[1] : "";

  const seen = new Set<string>();
  const items: CommandAuditItem[] = [];

  for (const ch of plan.ipcChannels) {
    if (seen.has(ch.rustCommand)) continue;
    seen.add(ch.rustCommand);

    const body = extractRustFnBody(combinedRust, ch.rustCommand);
    const definedInRust = body !== null;
    const registeredInHandler = new RegExp(`\\b${ch.rustCommand}\\b`).test(handlerBlock);

    const unimplementedSubActions: string[] = [];
    if (body && ch.subActions.length > 0) {
      for (const act of ch.subActions) {
        const stubRe = new RegExp(`UNIMPLEMENTED:\\s*${escapeRe(ch.channel)}\\.${escapeRe(act)}\\b`);
        if (stubRe.test(body)) {
          unimplementedSubActions.push(act);
        }
      }
    }

    const hasTopLevelStub =
      body === null ||
      /\bUNIMPLEMENTED:|\btodo!\s*\(|\bunimplemented!\s*\(|\bpanic!\s*\(\s*"[^"]*(?:not implemented|todo)/i.test(
        body
      );

    const autoPortRe = new RegExp(
      `//\\s*auto-ported by bye-electron[^\\n]*\\n(?://[^\\n]*\\n)?(?:#\\[tauri::command\\]\\s*\\n)?(?:pub\\s+)?(?:async\\s+)?fn\\s+${escapeRe(ch.rustCommand)}\\s*(?:<[^>]*>)?\\s*\\(`
    );
    const autoPorted = autoPortRe.test(combinedRust);

    const implemented =
      definedInRust &&
      registeredInHandler &&
      !hasTopLevelStub &&
      unimplementedSubActions.length === 0;

    items.push({
      channel: ch.channel,
      rustCommand: ch.rustCommand,
      definedInRust,
      registeredInHandler,
      implemented,
      autoPorted,
      unimplementedSubActions,
    });
  }

  return { rustScaffoldPresent, unsafeBlockCount, commands: items };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface CandidateReplayRow {
  seq?: number;
  channel?: string;
  rustCommand?: string;
  result?: unknown;
  error?: string;
  durationMs?: number;
}

function loadCandidateResults(candidatePath: string): CandidateReplayRow[] | null {
  if (!existsSync(candidatePath)) return null;
  const raw = readFileSync(candidatePath, "utf8").trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    return JSON.parse(raw) as CandidateReplayRow[];
  }
  const rows: CandidateReplayRow[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed) as CandidateReplayRow);
    } catch {
      continue;
    }
  }
  return rows;
}

function resolveCargoEnv(srcTauriDir: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (process.platform !== "win32" || env.RUSTUP_TOOLCHAIN) {
    return env;
  }
  const tcPath = resolve(srcTauriDir, "rust-toolchain.toml");
  const tcContent = existsSync(tcPath) ? readFileSync(tcPath, "utf8") : "";
  if (tcContent.includes("msvc")) {
    return env;
  }
  // If default host is gnu on Windows but MSVC toolchain is installed, prefer MSVC to avoid missing dlltool.exe
  const listRes = spawnSync("rustup", ["toolchain", "list"], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (
    listRes.status === 0 &&
    listRes.stdout.includes("windows-gnu (active") &&
    listRes.stdout.includes("stable-x86_64-pc-windows-msvc")
  ) {
    env.RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-msvc";
  }
  return env;
}

function readCrateNameFromCargoToml(cargoTomlPath: string, fallbackAppName: string): string {
  try {
    const raw = readFileSync(cargoTomlPath, "utf8");
    const libMatch = raw.match(/\[lib\][\s\S]*?name\s*=\s*"([^"]+)"/);
    if (libMatch) {
      return libMatch[1].replace(/_lib$/, "");
    }
    const pkgMatch = raw.match(/\[package\][\s\S]*?name\s*=\s*"([^"]+)"/);
    if (pkgMatch) {
      return pkgMatch[1];
    }
  } catch {
    // fallback
  }
  return toCrateName(fallbackAppName);
}

function runConfigChecks(srcTauriDir: string): VerifyReport["configChecks"] {
  const warnings: string[] = [];
  let tauriConfValid = false;
  let capabilitiesValid = false;
  let shimWiredInHtml: boolean | null = null;

  const confPath = resolve(srcTauriDir, "tauri.conf.json");
  let frontendDist: string | null = null;
  if (existsSync(confPath)) {
    try {
      const parsed = JSON.parse(readFileSync(confPath, "utf8")) as {
        build?: { frontendDist?: string };
      };
      tauriConfValid = true;
      if (typeof parsed.build?.frontendDist === "string") {
        frontendDist = parsed.build.frontendDist;
      }
    } catch {
      warnings.push("src-tauri/tauri.conf.json is not valid JSON.");
    }
  } else {
    warnings.push("src-tauri/tauri.conf.json is missing.");
  }

  const capPath = resolve(srcTauriDir, "capabilities", "default.json");
  if (existsSync(capPath)) {
    try {
      const cap = JSON.parse(readFileSync(capPath, "utf8")) as {
        permissions?: unknown;
      };
      capabilitiesValid = Array.isArray(cap.permissions);
      if (!capabilitiesValid) {
        warnings.push("src-tauri/capabilities/default.json is missing a permissions array.");
      }
    } catch {
      warnings.push("src-tauri/capabilities/default.json is not valid JSON.");
    }
  } else {
    warnings.push("src-tauri/capabilities/default.json is missing.");
  }

  if (frontendDist) {
    const indexPath = resolve(srcTauriDir, frontendDist, "index.html");
    if (existsSync(indexPath)) {
      const html = readFileSync(indexPath, "utf8");
      shimWiredInHtml = html.includes("electron-shim.js");
      if (!shimWiredInHtml) {
        warnings.push(
          `index.html in ${frontendDist} does not include <script src="./electron-shim.js"></script> yet.`
        );
      }
    }
  }

  return { tauriConfValid, capabilitiesValid, shimWiredInHtml, warnings };
}

export function runVerify(options: VerifyOptions): VerifyReport {
  const rootDir = resolve(options.targetDir);
  const plan = loadPlanOrScan(rootDir);
  const appName = plan.project.appName ?? "electron-app";

  const audit = auditRustPort(rootDir, plan);
  const totalCommands = audit.commands.length;
  const definedCommands = audit.commands.filter((c) => c.definedInRust).length;
  const registeredCommands = audit.commands.filter((c) => c.registeredInHandler).length;
  const implementedCommands = audit.commands.filter((c) => c.implemented).length;
  const autoPortedCommands = audit.commands.filter((c) => c.autoPorted).length;
  const percentImplemented =
    totalCommands === 0 ? 100 : Math.round((implementedCommands / totalCommands) * 1000) / 10;

  const srcTauriDir = resolve(rootDir, "src-tauri");
  const cargoToml = resolve(srcTauriDir, "Cargo.toml");

  // Replay recorded IPC calls against candidate Tauri results if present
  const recordingsPath = resolve(rootDir, ".bye-electron", "recordings.json");
  const candidatePath = options.candidateFile
    ? resolve(rootDir, options.candidateFile)
    : resolve(rootDir, ".bye-electron", "tauri-results.jsonl");

  const rustReplay = {
    ran: false,
    passed: null as boolean | null,
    output: null as string | null,
  };

  if (options.replay && existsSync(cargoToml) && existsSync(recordingsPath)) {
    const commandsRsPath = resolve(srcTauriDir, "src", "commands.rs");
    const replayTestPath = resolve(srcTauriDir, "tests", "bye_electron_replay.rs");
    const shouldRefreshHarness =
      !existsSync(replayTestPath) ||
      readFileSync(replayTestPath, "utf8").startsWith(REPLAY_HARNESS_MARKER);

    if (shouldRefreshHarness && existsSync(commandsRsPath)) {
      const crateName = readCrateNameFromCargoToml(cargoToml, appName);
      const commandsSrc = readFileSync(commandsRsPath, "utf8");
      const harnessSrc = buildReplayTestRs(
        crateName,
        plan.ipcChannels,
        commandsSrc,
        plan.recommendedPlugins
      );
      mkdirSync(resolve(srcTauriDir, "tests"), { recursive: true });
      writeFileSync(replayTestPath, harnessSrc, "utf8");
    }

    rustReplay.ran = true;
    const res = spawnSync(
      "cargo",
      ["test", "--test", "bye_electron_replay", "--", "--nocapture"],
      {
        cwd: srcTauriDir,
        env: {
          ...resolveCargoEnv(srcTauriDir),
          BYE_ELECTRON_RECORDINGS: recordingsPath,
          BYE_ELECTRON_CANDIDATE_OUT: candidatePath,
        },
        encoding: "utf8",
        timeout: 300_000,
      }
    );
    rustReplay.passed = res.status === 0;
    const rawOut = ((res.stdout ?? "") + "\n" + (res.stderr ?? "")).trim();
    const timedOut = (res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const suffix = timedOut
      ? "\n[bye-electron] cargo test replay timed out after 300s (first-time crate build is cached; retry verify --replay)."
      : "";
    rustReplay.output = (rawOut + suffix).slice(-4000);
  }

  if (options.runnerCommand) {
    spawnSync(options.runnerCommand, {
      cwd: rootDir,
      shell: true,
      stdio: "inherit",
      env: {
        ...process.env,
        BYE_ELECTRON_RECORDINGS: recordingsPath,
        BYE_ELECTRON_CANDIDATE_OUT: candidatePath,
      },
      timeout: 120_000,
    });
  }

  const hasRecordings = existsSync(recordingsPath);
  let bundle: RecordingBundle | null = null;
  if (hasRecordings) {
    try {
      bundle = JSON.parse(readFileSync(recordingsPath, "utf8")) as RecordingBundle;
    } catch {
      bundle = null;
    }
  }

  const candidateRows = loadCandidateResults(candidatePath);
  const hasCandidateResults = candidateRows !== null;
  const ignoreKeys = new Set([
    ...DEFAULT_IGNORE_KEYS,
    ...(options.ignoreKeys ?? []),
  ]);

  const cases: ReplayCaseResult[] = [];
  if (bundle && bundle.calls.length > 0) {
    const bySeq = new Map<number, CandidateReplayRow>();
    const byChannelQueue = new Map<string, CandidateReplayRow[]>();
    if (candidateRows) {
      for (const row of candidateRows) {
        if (typeof row.seq === "number") {
          bySeq.set(row.seq, row);
        }
        const key = row.channel ?? row.rustCommand ?? "";
        if (key) {
          const q = byChannelQueue.get(key) ?? [];
          q.push(row);
          byChannelQueue.set(key, q);
        }
      }
    }

    for (const call of bundle.calls) {
      const candidate =
        bySeq.get(call.seq) ??
        byChannelQueue.get(call.channel)?.shift() ??
        byChannelQueue.get(call.rustCommand)?.shift();

      if (!candidate) {
        cases.push({
          seq: call.seq,
          channel: call.channel,
          rustCommand: call.rustCommand,
          status: "missing",
          diffs: [],
          electronDurationMs: call.durationMs,
          tauriDurationMs: null,
        });
        continue;
      }

      const diffs: ParityDiff[] = [];
      if (call.error !== undefined || candidate.error !== undefined) {
        if (call.error !== candidate.error) {
          diffs.push({ path: "$.error", expected: call.error, actual: candidate.error });
        }
      } else {
        diffs.push(...deepDiff(call.result, candidate.result, ignoreKeys, "$.result"));
      }

      cases.push({
        seq: call.seq,
        channel: call.channel,
        rustCommand: call.rustCommand,
        status: diffs.length === 0 ? "pass" : "fail",
        diffs,
        electronDurationMs: call.durationMs,
        tauriDurationMs:
          typeof candidate.durationMs === "number" ? candidate.durationMs : null,
      });
    }
  }

  const totalCases = cases.length;
  const passed = cases.filter((c) => c.status === "pass").length;
  const failed = cases.filter((c) => c.status === "fail").length;
  const missing = cases.filter((c) => c.status === "missing").length;
  const parityPercent =
    totalCases > 0 && hasCandidateResults
      ? Math.round((passed / totalCases) * 1000) / 10
      : null;

  // Optional cargo check gate
  const cargoCheck = {
    ran: false,
    passed: null as boolean | null,
    output: null as string | null,
  };
  const configChecks = runConfigChecks(srcTauriDir);
  if (options.cargoCheck && existsSync(cargoToml)) {
    cargoCheck.ran = true;
    const res = spawnSync("cargo", ["check"], {
      cwd: srcTauriDir,
      env: resolveCargoEnv(srcTauriDir),
      encoding: "utf8",
      timeout: 300_000,
    });
    cargoCheck.passed = res.status === 0;
    const rawOut = ((res.stdout ?? "") + "\n" + (res.stderr ?? "")).trim();
    const timedOut = (res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const suffix = timedOut
      ? "\n[bye-electron] cargo check timed out after 300s (first-time crate download is cached; retry verify --cargo-check)."
      : "";
    cargoCheck.output = (rawOut + suffix).slice(-4000);
  }

  let verdict: VerifyReport["verdict"] = "IN_PROGRESS";
  const configBroken =
    audit.rustScaffoldPresent &&
    (!configChecks.tauriConfValid || !configChecks.capabilitiesValid);
  if (failed > 0 || cargoCheck.passed === false || rustReplay.passed === false || configBroken) {
    verdict = "FAILED";
  } else if (
    audit.rustScaffoldPresent &&
    implementedCommands === totalCommands &&
    (!hasRecordings || (hasCandidateResults && missing === 0 && failed === 0)) &&
    (!rustReplay.ran || rustReplay.passed === true) &&
    (!cargoCheck.ran || cargoCheck.passed === true)
  ) {
    verdict = "VERIFIED";
  }

  const report: VerifyReport = {
    schemaVersion: "0.1",
    generatedAt: new Date().toISOString(),
    targetDir: rootDir,
    appName,
    rustScaffoldPresent: audit.rustScaffoldPresent,
    portProgress: {
      totalCommands,
      definedCommands,
      registeredCommands,
      implementedCommands,
      autoPortedCommands,
      unsafeBlockCount: audit.unsafeBlockCount,
      percentImplemented,
      commands: audit.commands,
    },
    replay: {
      hasRecordings,
      hasCandidateResults,
      totalCases,
      passed,
      failed,
      missing,
      parityPercent,
      cases,
    },
    rustReplay,
    cargoCheck,
    configChecks,
    verdict,
  };

  // Persist latest verify snapshot for `bye-electron bench`
  const byeDir = resolve(rootDir, ".bye-electron");
  if (existsSync(byeDir)) {
    mkdirSync(byeDir, { recursive: true });
    writeFileSync(
      resolve(byeDir, "verify.json"),
      JSON.stringify(report, null, 2) + "\n",
      "utf8"
    );
  }

  return report;
}
