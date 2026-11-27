import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { RecordingBundle } from "../record/types.js";
import { toCrateName } from "../scaffold/tauri.js";
import { analyzeProject } from "../scanner/analyze.js";
import type { VerifyReport } from "../verify/types.js";
import { renderBenchSvg } from "./card.js";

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
  electronRamMb?: number;
  electronSizeMb?: number;
  electronLaunchMs?: number;
  tauriRamMb?: number;
  tauriSizeMb?: number;
  tauriLaunchMs?: number;
}

export interface BenchReport {
  schemaVersion: "0.1";
  generatedAt: string;
  targetDir: string;
  appName: string;
  ramLabel: string;
  idleRam: MetricComparison;
  appSize: MetricComparison;
  coldLaunch: MetricComparison;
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

function detectTauriReleaseSizeMb(rootDir: string, appName: string): number | null {
  const releaseDir = resolve(rootDir, "src-tauri", "target", "release");
  if (!existsSync(releaseDir)) return null;

  const crateName = toCrateName(appName);
  const directCandidates = [
    `${crateName}.exe`,
    `${appName}.exe`,
    crateName,
    appName,
  ];
  for (const name of directCandidates) {
    const p = join(releaseDir, name);
    if (existsSync(p)) {
      try {
        const st = statSync(p);
        if (st.isFile() && st.size > 0) {
          return roundMetric(st.size / (1024 * 1024));
        }
      } catch {
        // continue
      }
    }
  }

  // Fallback: scan release directory for largest non-build-script binary or installer
  try {
    const entries = readdirSync(releaseDir, { withFileTypes: true });
    let bestSize = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.startsWith("build-script")) continue;
      const isWinExe = entry.name.endsWith(".exe");
      const isUnixBin =
        process.platform !== "win32" &&
        !entry.name.includes(".") &&
        (statSync(join(releaseDir, entry.name)).mode & 0o111) !== 0;
      if (isWinExe || isUnixBin) {
        const sz = statSync(join(releaseDir, entry.name)).size;
        if (sz > bestSize) bestSize = sz;
      }
    }
    return bestSize > 0 ? roundMetric(bestSize / (1024 * 1024)) : null;
  } catch {
    return null;
  }
}

interface TauriBaselineFile {
  idleRamMb?: number;
  appSizeMb?: number;
  coldLaunchMs?: number;
}

export function runBench(options: BenchOptions): BenchReport {
  const rootDir = resolve(options.targetDir);
  const byeDir = resolve(rootDir, ".bye-electron");

  let appName = "electron-app";
  let electronRam: number | null = null;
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
  let tauriSize: number | null = detectTauriReleaseSizeMb(rootDir, appName);
  let tauriLaunch: number | null = null;

  const tauriBasePath = resolve(byeDir, "tauri-baseline.json");
  if (existsSync(tauriBasePath)) {
    try {
      const tb = JSON.parse(readFileSync(tauriBasePath, "utf8")) as TauriBaselineFile;
      if (typeof tb.idleRamMb === "number") tauriRam = tb.idleRamMb;
      if (typeof tb.appSizeMb === "number") tauriSize = tb.appSizeMb;
      if (typeof tb.coldLaunchMs === "number") tauriLaunch = tb.coldLaunchMs;
    } catch {
      // ignore
    }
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
    schemaVersion: "0.1",
    generatedAt: new Date().toISOString(),
    targetDir: rootDir,
    appName,
    ramLabel: options.ramLabel || "Idle RAM",
    idleRam: compareLowerIsBetter(electronRam, tauriRam, "MB"),
    appSize: compareLowerIsBetter(electronSize, tauriSize, "MB"),
    coldLaunch: compareLowerIsBetter(electronLaunch, tauriLaunch, "ms"),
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
