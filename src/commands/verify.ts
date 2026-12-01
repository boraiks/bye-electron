import { runVerify } from "../verify/parity.js";
import type { VerifyOptions, VerifyReport } from "../verify/types.js";

export function verifyProject(options: VerifyOptions): VerifyReport {
  return runVerify(options);
}

export function renderVerifyReport(report: VerifyReport): string {
  const lines: string[] = [];
  const p = report.portProgress;
  const r = report.replay;

  lines.push(`bye-electron verify [${report.verdict}]`);
  lines.push("=".repeat(64));
  lines.push(`App          : ${report.appName}`);
  lines.push(`Scaffold     : ${report.rustScaffoldPresent ? "src-tauri/ found" : "missing (run bye-electron scaffold)"}`);
  const autoNote = p.autoPortedCommands > 0 ? ` (${p.autoPortedCommands} auto-ported)` : "";
  lines.push(
    `Ported IPC   : ${p.implementedCommands}/${p.totalCommands} (${p.percentImplemented}%) implemented${autoNote} | ${p.registeredCommands}/${p.totalCommands} registered`
  );
  if (p.unsafeBlockCount > 0) {
    lines.push(`Safety Audit : ${p.unsafeBlockCount} unsafe block(s) found in src-tauri/src/`);
  }

  if (r.hasRecordings) {
    if (r.hasCandidateResults) {
      lines.push(
        `IPC Parity   : ${r.passed}/${r.totalCases} passed (${r.parityPercent}%) | ${r.failed} failed | ${r.missing} missing`
      );
    } else {
      lines.push(
        `IPC Parity   : ${r.totalCases} golden recording(s) ready, awaiting .bye-electron/tauri-results.jsonl`
      );
    }
  } else {
    lines.push("IPC Parity   : no .bye-electron/recordings.json yet (run bye-electron record)");
  }

  if (report.rustReplay?.ran) {
    lines.push(`Rust Replay  : ${report.rustReplay.passed ? "PASSED" : "FAILED"}`);
    if (!report.rustReplay.passed && report.rustReplay.output) {
      lines.push("");
      lines.push("Rust Replay Output");
      for (const l of report.rustReplay.output.split(/\r?\n/).slice(-12)) {
        lines.push(`  ${l}`);
      }
    }
  }

  if (report.cargoCheck.ran) {
    lines.push(`Cargo Check  : ${report.cargoCheck.passed ? "PASSED" : "FAILED"}`);
    if (!report.cargoCheck.passed && report.cargoCheck.output) {
      lines.push("");
      lines.push("Cargo Check Output");
      for (const l of report.cargoCheck.output.split(/\r?\n/).slice(-12)) {
        lines.push(`  ${l}`);
      }
    }
  }

  if (report.configChecks.warnings.length > 0) {
    lines.push("");
    lines.push(`Config & Wiring Checks (${report.configChecks.warnings.length} warning(s))`);
    for (const w of report.configChecks.warnings) {
      lines.push(`  - ${w}`);
    }
  }

  const remaining = p.commands.filter((c) => !c.implemented);
  if (remaining.length > 0) {
    lines.push("");
    lines.push(`Remaining Rust Commands (${remaining.length})`);
    for (const item of remaining.slice(0, 12)) {
      const subs =
        item.unimplementedSubActions.length > 0
          ? ` (pending actions: ${item.unimplementedSubActions.slice(0, 4).join(", ")}${item.unimplementedSubActions.length > 4 ? ", ..." : ""})`
          : "";
      const state = !item.definedInRust
        ? "missing fn"
        : !item.registeredInHandler
          ? "unregistered"
          : "stub";
      lines.push(`  - ${item.rustCommand} <- "${item.channel}" [${state}]${subs}`);
    }
    if (remaining.length > 12) {
      lines.push(`  ... and ${remaining.length - 12} more`);
    }
  }

  const failedCases = r.cases.filter((c) => c.status === "fail");
  if (failedCases.length > 0) {
    lines.push("");
    lines.push(`Parity Mismatches (${failedCases.length})`);
    for (const fc of failedCases.slice(0, 8)) {
      lines.push(`  - #${fc.seq} "${fc.channel}" (${fc.rustCommand}):`);
      for (const d of fc.diffs.slice(0, 3)) {
        lines.push(
          `      ${d.path}: expected ${JSON.stringify(d.expected)}, got ${JSON.stringify(d.actual)}`
        );
      }
    }
  }

  lines.push("=".repeat(64));
  return lines.join("\n") + "\n";
}

export type {
  CommandAuditItem,
  ParityDiff,
  ReplayCaseResult,
  VerifyOptions,
  VerifyReport,
} from "../verify/types.js";
