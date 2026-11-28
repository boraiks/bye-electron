import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { RecordingBundle } from "../record/types.js";
import { analyzeProject } from "../scanner/analyze.js";
import type { VerifyReport } from "../verify/types.js";
import { renderBenchSvg } from "./card.js";
import {
  detectElectronExecutable,
  detectTauriReleaseBinaryPath,
  runLiveBenchmark,
  type LiveBenchmarkSummary,
} from "./runner.js";

export interface MetricComparison {
  electron: number | null;
  tauri: number | null;
  unit: string;
  deltaPercent: number | null;
  speedup: number | null;
}

export interface BenchOptions {
  targetDir: string;
  cardPath?: string;
  ramLabel?: string;
  run?: boolean;
  electronBin?: string;
  tauriBin?: string;
  trials?: number;
  settleMs?: number;
  electronRamMb?: number;
  electronSizeMb?: number;
  electronLaunchMs?: number;
  tauriRamMb?: number;
  tauriSizeMb?: number;
  tauriLaunchMs?: number;
}

export interface BenchReport {
  schemaVersion: "0.2";
  generatedAt: string;
  targetDir: string;
  appName: string;
  ramLabel: string;
  idleRam: MetricComparison;
  fullTreeRam: MetricComparison;
  appSize: MetricComparison;
  coldLaunch: MetricComparison;
  liveRuns?: {
    electron: LiveBenchmarkSummary | null;
    tauri: LiveBenchmarkSummary | null;
  };
  parity: {
    verdict: string | null;
    passed: number | null;
    total: number | null;
    percent: number | null;
  };
  cardPath: string | null;
}

function roundMetric(val: number): number {
  return val < 10 ? Math.round(val * 100) / 100 : Math.round(val * 10) / 10;
}

function compareLowerIsBetter(
  electron: number | null,
  tauri: number | null,
  unit: string
): MetricComparison {
  if (electron === null || tauri === null || electron <= 0 || tauri <= 0) {
    return { electron, tauri, unit, deltaPercent: null, speedup: null };
  }
  const deltaPercent = Math.round(((tauri - electron) / electron) * 1000) / 10;
  const speedup = Math.round((electron / tauri) * 10) / 10;
  return { electron, tauri, unit, deltaPercent, speedup };
}

function detectTauriReleaseSizeMb(rootDir: string, appName: string, overrideBin?: string): number | null {
  const binPath = overrideBin
    ? resolve(rootDir, overrideBin)
    : detectTauriReleaseBinaryPath(rootDir, appName);
  if (!binPath || !existsSync(binPath)) return null;
  try {
    const st = statSync(binPath);
    return st.isFile() && st.size > 0 ? roundMetric(st.size / (1024 * 1024)) : null;
  } catch {
    return null;
  }
}

interface TauriBaselineFile {
  idleRamMb?: number;
  fullTreeRamMb?: number;
  appSizeMb?: number;
  coldLaunchMs?: number;
  processCount?: number | null;
  trials?: number;
}

export function runBench(options: BenchOptions): BenchReport {
  const rootDir = resolve(options.targetDir);
  const byeDir = resolve(rootDir, ".bye-electron");

  let appName = "electron-app";
  let electronRam: number | null = null;
  let electronFullTreeRam: number | null = null;
  let electronSize: number | null = null;
  let electronLaunch: number | null = null;

  const recordingsPath = resolve(byeDir, "recordings.json");
  if (existsSync(recordingsPath)) {
    try {
      const rec = JSON.parse(readFileSync(recordingsPath, "utf8")) as RecordingBundle;
      appName = rec.appName || appName;
      electronRam = rec.baseline.idleRamMb;
      electronSize = rec.baseline.electronRuntimeDiskMb;
      electronLaunch = rec.baseline.coldLaunchMs;
    } catch {
      // ignore malformed file
    }
  } else {
    const scan = analyzeProject(rootDir);
    if (scan.project.appName) appName = scan.project.appName;
  }

  let tauriRam: number | null = null;
  let tauriFullTreeRam: number | null = null;
  let tauriSize: number | null = detectTauriReleaseSizeMb(rootDir, appName, options.tauriBin);
  let tauriLaunch: number | null = null;

  const tauriBasePath = resolve(byeDir, "tauri-baseline.json");
  if (existsSync(tauriBasePath)) {
    try {
      const tb = JSON.parse(readFileSync(tauriBasePath, "utf8")) as TauriBaselineFile;
      if (typeof tb.idleRamMb === "number") tauriRam = tb.idleRamMb;
      if (typeof tb.fullTreeRamMb === "number") tauriFullTreeRam = tb.fullTreeRamMb;
      if (typeof tb.appSizeMb === "number") tauriSize = tb.appSizeMb;
      if (typeof tb.coldLaunchMs === "number") tauriLaunch = tb.coldLaunchMs;
    } catch {
      // ignore
    }
  }

  let liveRuns: BenchReport["liveRuns"] | undefined;
  let ramLabel = options.ramLabel || "Idle RAM";

  if (options.run) {
    const trials = options.trials ?? 3;
    const settleMs = options.settleMs ?? 4500;
    let electronLive: LiveBenchmarkSummary | null = null;
    let tauriLive: LiveBenchmarkSummary | null = null;

    const eTarget = options.electronBin
      ? { executable: resolve(rootDir, options.electronBin), args: ["."] }
      : detectElectronExecutable(rootDir);
    if (eTarget && existsSync(eTarget.executable)) {
      electronLive = runLiveBenchmark("electron", eTarget.executable, eTarget.args, rootDir, trials, settleMs);
      if (electronLive.medianMainHostRamMb !== null) electronRam = electronLive.medianMainHostRamMb;
      if (electronLive.medianFullTreePrivateRamMb !== null) {
        electronFullTreeRam = electronLive.medianFullTreePrivateRamMb;
      } else if (electronLive.medianFullTreeWorkingSetMb !== null) {
        electronFullTreeRam = electronLive.medianFullTreeWorkingSetMb;
      }
      if (electronLive.medianColdLaunchMs !== null) electronLaunch = electronLive.medianColdLaunchMs;
    }

    const tBin = options.tauriBin
      ? resolve(rootDir, options.tauriBin)
      : detectTauriReleaseBinaryPath(rootDir, appName);
    if (tBin && existsSync(tBin)) {
      tauriLive = runLiveBenchmark("tauri", tBin, [], rootDir, trials, settleMs);
      if (tauriLive.medianMainHostRamMb !== null) tauriRam = tauriLive.medianMainHostRamMb;
      if (tauriLive.medianFullTreePrivateRamMb !== null) {
        tauriFullTreeRam = tauriLive.medianFullTreePrivateRamMb;
      } else if (tauriLive.medianFullTreeWorkingSetMb !== null) {
        tauriFullTreeRam = tauriLive.medianFullTreeWorkingSetMb;
      }
      if (tauriLive.medianColdLaunchMs !== null) tauriLaunch = tauriLive.medianColdLaunchMs;

      mkdirSync(byeDir, { recursive: true });
      writeFileSync(
        tauriBasePath,
        JSON.stringify(
          {
            capturedAt: new Date().toISOString(),
            idleRamMb: tauriRam,
            fullTreeRamMb: tauriFullTreeRam,
            appSizeMb: tauriSize,
            coldLaunchMs: tauriLaunch,
            processCount: tauriLive.medianProcessCount,
            trials,
          },
          null,
          2
        ) + "\n",
        "utf8"
      );
    }

    if (!options.ramLabel && (electronLive || tauriLive)) {
      ramLabel = "Host Process RAM";
    }
    liveRuns = { electron: electronLive, tauri: tauriLive };
  }

  if (typeof options.electronRamMb === "number") electronRam = options.electronRamMb;
  if (typeof options.electronSizeMb === "number") electronSize = options.electronSizeMb;
  if (typeof options.electronLaunchMs === "number") electronLaunch = options.electronLaunchMs;
  if (typeof options.tauriRamMb === "number") tauriRam = options.tauriRamMb;
  if (typeof options.tauriSizeMb === "number") tauriSize = options.tauriSizeMb;
  if (typeof options.tauriLaunchMs === "number") tauriLaunch = options.tauriLaunchMs;

  const parity = {
    verdict: null as string | null,
    passed: null as number | null,
    total: null as number | null,
    percent: null as number | null,
  };
  const verifyPath = resolve(byeDir, "verify.json");
  if (existsSync(verifyPath)) {
    try {
      const v = JSON.parse(readFileSync(verifyPath, "utf8")) as VerifyReport;
      parity.verdict = v.verdict;
      if (v.replay.hasCandidateResults && v.replay.totalCases > 0) {
        parity.passed = v.replay.passed;
        parity.total = v.replay.totalCases;
        parity.percent = v.replay.parityPercent;
      }
    } catch {
      // ignore
    }
  }

  const report: BenchReport = {
    schemaVersion: "0.2",
    generatedAt: new Date().toISOString(),
    targetDir: rootDir,
    appName,
    ramLabel,
    idleRam: compareLowerIsBetter(electronRam, tauriRam, "MB"),
    fullTreeRam: compareLowerIsBetter(electronFullTreeRam, tauriFullTreeRam, "MB"),
    appSize: compareLowerIsBetter(electronSize, tauriSize, "MB"),
    coldLaunch: compareLowerIsBetter(electronLaunch, tauriLaunch, "ms"),
    ...(liveRuns ? { liveRuns } : {}),
    parity,
    cardPath: null,
  };

  if (options.cardPath) {
    const absCard = resolve(rootDir, options.cardPath);
    mkdirSync(dirname(absCard), { recursive: true });
    writeFileSync(absCard, renderBenchSvg(report), "utf8");
    report.cardPath = absCard;
  }

  return report;
}
