import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { toCrateName } from "../scaffold/tauri.js";

export interface LiveTrialSample {
  alive: boolean;
  coldLaunchMs: number | null;
  processCount: number;
  mainHostRamMb: number;
  fullTreeWorkingSetMb: number;
  fullTreePrivateRamMb: number | null;
}

export interface LiveBenchmarkSummary {
  runtime: "electron" | "tauri";
  executable: string;
  trials: number;
  medianColdLaunchMs: number | null;
  medianMainHostRamMb: number | null;
  medianFullTreeWorkingSetMb: number | null;
  medianFullTreePrivateRamMb: number | null;
  medianProcessCount: number | null;
  samples: LiveTrialSample[];
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const val = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(val * 10) / 10;
}

function runWindowsTrial(
  executable: string,
  args: string[],
  cwd: string,
  settleMs: number
): LiveTrialSample | null {
  const argLiteral = args.map((a) => `'${a.replace(/'/g, "''")}'`).join(", ");
  const exeLiteral = executable.replace(/'/g, "''");
  const cwdLiteral = cwd.replace(/'/g, "''");
  const settleSec = Math.max(1, Math.round(settleMs / 1000));

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
function Get-Tree($rootPid) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, WorkingSetSize, PrivatePageCount
  $set = [System.Collections.Generic.HashSet[int]]::new()
  [void]$set.Add($rootPid)
  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($p in $all) {
      if ($set.Contains([int]$p.ParentProcessId) -and -not $set.Contains([int]$p.ProcessId)) {
        [void]$set.Add([int]$p.ProcessId)
        $changed = $true
      }
    }
  }
  return @($all | Where-Object { $set.Contains([int]$_.ProcessId) })
}
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$argArr = @(${argLiteral})
if ($argArr.Count -gt 0) {
  $proc = Start-Process -FilePath '${exeLiteral}' -ArgumentList $argArr -WorkingDirectory '${cwdLiteral}' -PassThru
} else {
  $proc = Start-Process -FilePath '${exeLiteral}' -WorkingDirectory '${cwdLiteral}' -PassThru
}
$winMs = $null
while ($sw.ElapsedMilliseconds -lt 15000) {
  $proc.Refresh()
  if ($proc.HasExited) { break }
  if ($proc.MainWindowHandle -ne 0) {
    $winMs = [int]$sw.ElapsedMilliseconds
    break
  }
  Start-Sleep -Milliseconds 15
}
Start-Sleep -Seconds ${settleSec}
$proc.Refresh()
$alive = -not $proc.HasExited
$tree = Get-Tree $proc.Id
$wsSum = [math]::Round((($tree | Measure-Object WorkingSetSize -Sum).Sum) / 1MB, 1)
$privSum = [math]::Round((($tree | Measure-Object PrivatePageCount -Sum).Sum) / 1MB, 1)
$main = $tree | Where-Object { $_.ProcessId -eq $proc.Id } | Select-Object -First 1
$mainWs = if ($main) { [math]::Round($main.WorkingSetSize / 1MB, 1) } else { 0 }
foreach ($p in $tree) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
[PSCustomObject]@{
  alive = $alive
  coldLaunchMs = $winMs
  processCount = $tree.Count
  mainHostRamMb = $mainWs
  fullTreeWorkingSetMb = $wsSum
  fullTreePrivateRamMb = $privSum
} | ConvertTo-Json -Compress
`;

  const res = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
    encoding: "utf8",
    timeout: Math.max(30_000, settleMs + 25_000),
  });
  if (res.status !== 0 || !res.stdout) return null;
  const lines = res.stdout.trim().split(/\r?\n/).filter(Boolean);
  const last = lines[lines.length - 1];
  try {
    const parsed = JSON.parse(last) as LiveTrialSample;
    return parsed;
  } catch {
    return null;
  }
}

function samplePosixTree(rootPid: number): {
  processCount: number;
  mainHostRamMb: number;
  fullTreeWorkingSetMb: number;
  pids: number[];
} {
  const res = spawnSync("ps", ["-eo", "pid=,ppid=,rss="], { encoding: "utf8", timeout: 5000 });
  if (res.status !== 0 || !res.stdout) {
    return { processCount: 0, mainHostRamMb: 0, fullTreeWorkingSetMb: 0, pids: [rootPid] };
  }
  const rows: Array<{ pid: number; ppid: number; rssKb: number }> = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    const rssKb = Number(parts[2]);
    if (Number.isFinite(pid) && Number.isFinite(ppid) && Number.isFinite(rssKb)) {
      rows.push({ pid, ppid, rssKb });
    }
  }
  const set = new Set<number>([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of rows) {
      if (set.has(r.ppid) && !set.has(r.pid)) {
        set.add(r.pid);
        changed = true;
      }
    }
  }
  const matched = rows.filter((r) => set.has(r.pid));
  const main = matched.find((r) => r.pid === rootPid);
  const totalKb = matched.reduce((sum, r) => sum + r.rssKb, 0);
  return {
    processCount: matched.length,
    mainHostRamMb: main ? Math.round((main.rssKb / 1024) * 10) / 10 : 0,
    fullTreeWorkingSetMb: Math.round((totalKb / 1024) * 10) / 10,
    pids: [...set],
  };
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function runPosixTrial(
  executable: string,
  args: string[],
  cwd: string,
  settleMs: number
): LiveTrialSample | null {
  const t0 = Date.now();
  const child = spawn(executable, args, {
    cwd,
    stdio: "ignore",
    detached: true,
  });
  if (!child.pid) return null;
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });

  sleepSync(Math.max(1000, settleMs));
  const tree = samplePosixTree(child.pid);
  const alive = !exited && tree.processCount > 0;
  for (const pid of tree.pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // ignore
    }
  }
  sleepSync(300);
  for (const pid of tree.pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ignore
    }
  }

  return {
    alive,
    coldLaunchMs: Date.now() - t0 > 0 ? null : null,
    processCount: tree.processCount,
    mainHostRamMb: tree.mainHostRamMb,
    fullTreeWorkingSetMb: tree.fullTreeWorkingSetMb,
    fullTreePrivateRamMb: null,
  };
}

export function detectElectronExecutable(rootDir: string): { executable: string; args: string[] } | null {
  const winExe = resolve(rootDir, "node_modules", "electron", "dist", "electron.exe");
  if (existsSync(winExe)) return { executable: winExe, args: ["."] };
  const macApp = resolve(
    rootDir,
    "node_modules",
    "electron",
    "dist",
    "Electron.app",
    "Contents",
    "MacOS",
    "Electron"
  );
  if (existsSync(macApp)) return { executable: macApp, args: ["."] };
  const linuxBin = resolve(rootDir, "node_modules", "electron", "dist", "electron");
  if (existsSync(linuxBin)) return { executable: linuxBin, args: ["."] };
  return null;
}

export function detectTauriReleaseBinaryPath(rootDir: string, appName: string): string | null {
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
        if (statSync(p).isFile()) return p;
      } catch {
        // continue
      }
    }
  }

  try {
    const entries = readdirSync(releaseDir, { withFileTypes: true });
    let bestPath: string | null = null;
    let bestSize = 0;
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith("build-script")) continue;
      const full = join(releaseDir, entry.name);
      const isWinExe = entry.name.endsWith(".exe");
      const isUnixBin =
        process.platform !== "win32" &&
        !entry.name.includes(".") &&
        (statSync(full).mode & 0o111) !== 0;
      if (isWinExe || isUnixBin) {
        const sz = statSync(full).size;
        if (sz > bestSize) {
          bestSize = sz;
          bestPath = full;
        }
      }
    }
    return bestPath;
  } catch {
    return null;
  }
}

export function runLiveBenchmark(
  runtime: "electron" | "tauri",
  executable: string,
  args: string[],
  cwd: string,
  trials = 3,
  settleMs = 4500
): LiveBenchmarkSummary {
  const count = Math.max(1, Math.min(7, Math.floor(trials)));
  const samples: LiveTrialSample[] = [];
  for (let i = 0; i < count; i++) {
    const sample =
      process.platform === "win32"
        ? runWindowsTrial(executable, args, cwd, settleMs)
        : runPosixTrial(executable, args, cwd, settleMs);
    if (sample && sample.alive) {
      samples.push(sample);
    }
    if (i + 1 < count) {
      sleepSync(1200);
    }
  }

  return {
    runtime,
    executable,
    trials: count,
    medianColdLaunchMs: medianOf(
      samples.map((s) => s.coldLaunchMs).filter((v): v is number => typeof v === "number")
    ),
    medianMainHostRamMb: medianOf(samples.map((s) => s.mainHostRamMb)),
    medianFullTreeWorkingSetMb: medianOf(samples.map((s) => s.fullTreeWorkingSetMb)),
    medianFullTreePrivateRamMb: medianOf(
      samples.map((s) => s.fullTreePrivateRamMb).filter((v): v is number => typeof v === "number")
    ),
    medianProcessCount: medianOf(samples.map((s) => s.processCount)),
    samples,
  };
}
