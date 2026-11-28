import { runBench, type BenchOptions, type BenchReport, type MetricComparison } from "../bench/compare.js";

export function benchProject(options: BenchOptions): BenchReport {
  return runBench(options);
}

function fmtRow(label: string, m: MetricComparison, preferSpeedup: boolean): string {
  const e = m.electron !== null ? `${m.electron} ${m.unit}` : "n/a";
  const t = m.tauri !== null ? `${m.tauri} ${m.unit}` : "n/a";
  let delta = "-";
  if (preferSpeedup && m.speedup !== null) {
    delta = `${m.speedup}x faster (${m.deltaPercent}%)`;
  } else if (m.deltaPercent !== null) {
    delta = `${m.deltaPercent > 0 ? "+" : ""}${m.deltaPercent}%`;
  }
  return `  ${label.padEnd(23)} | ${e.padEnd(14)} | ${t.padEnd(14)} | ${delta}`;
}

export function renderBenchReport(report: BenchReport): string {
  const lines: string[] = [];
  lines.push(`bye-electron bench - ${report.appName}`);
  lines.push("=".repeat(80));
  lines.push(`  ${"Metric".padEnd(23)} | ${"Electron".padEnd(14)} | ${"Tauri v2".padEnd(14)} | Change`);
  lines.push("-".repeat(80));
  lines.push(fmtRow(report.ramLabel || "Idle RAM", report.idleRam, false));
  if (report.fullTreeRam.electron !== null || report.fullTreeRam.tauri !== null) {
    lines.push(fmtRow("Full Tree RAM", report.fullTreeRam, false));
  }
  lines.push(fmtRow("App Size", report.appSize, false));
  lines.push(fmtRow("Cold Launch", report.coldLaunch, true));
  lines.push("-".repeat(80));

  if (report.parity.passed !== null && report.parity.total !== null) {
    lines.push(
      `IPC Parity   : ${report.parity.passed}/${report.parity.total} (${report.parity.percent}%) [${report.parity.verdict}]`
    );
  } else if (report.parity.verdict) {
    lines.push(`Verify State : ${report.parity.verdict}`);
  }

  if (report.cardPath) {
    lines.push(`SVG Card     : ${report.cardPath}`);
  } else {
    lines.push("Tip          : pass --card bench.svg to export a shareable benchmark card");
  }
  lines.push("=".repeat(80));
  return lines.join("\n") + "\n";
}

export type { BenchOptions, BenchReport, MetricComparison } from "../bench/compare.js";
