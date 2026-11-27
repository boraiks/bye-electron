import { runRecord } from "../record/hook.js";
import type { RecordOptions, RecordResult } from "../record/types.js";

export function recordProject(options: RecordOptions): RecordResult {
  return runRecord(options);
}

export function renderRecordResult(result: RecordResult): string {
  const b = result.bundle;
  const lines: string[] = [];
  lines.push("bye-electron record");
  lines.push("=".repeat(64));
  lines.push(`App          : ${b.appName}`);
  lines.push(`Mode         : ${result.mode}`);
  lines.push(`Hook         : ${result.hookPath}`);
  lines.push(`Bundle       : ${result.bundlePath}`);
  lines.push("-".repeat(64));
  lines.push(`Recorded IPC : ${b.calls.length} call(s) across ${Object.keys(b.channelSummary).length} channel(s)`);
  lines.push(`Cold Launch  : ${b.baseline.coldLaunchMs !== null ? `${b.baseline.coldLaunchMs} ms` : "not captured yet"}`);
  lines.push(`Idle RAM     : ${b.baseline.idleRamMb !== null ? `${b.baseline.idleRamMb} MB (${b.baseline.processCount ?? "?"} procs)` : "not captured yet"}`);
  lines.push(`Electron Bin : ${b.baseline.electronRuntimeDiskMb !== null ? `${b.baseline.electronRuntimeDiskMb} MB` : "not installed"}`);

  if (Object.keys(b.channelSummary).length > 0) {
    lines.push("");
    lines.push("Captured Channels");
    for (const [ch, count] of Object.entries(b.channelSummary).sort()) {
      lines.push(`  - ${ch}: ${count} call(s)`);
    }
  }

  if (result.mode === "prepared") {
    lines.push("");
    lines.push("How to record live Electron traffic:");
    lines.push(`  bye-electron record "${result.targetDir}" --cmd "npm start"`);
  }
  lines.push("=".repeat(64));
  return lines.join("\n") + "\n";
}

export type {
  ElectronBaseline,
  RecordedIpcCall,
  RecordingBundle,
  RecordOptions,
  RecordResult,
} from "../record/types.js";
