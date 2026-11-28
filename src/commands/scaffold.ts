import { analyzeProject } from "../scanner/analyze.js";
import { runScaffold } from "../scaffold/tauri.js";
import type { ScaffoldOptions, ScaffoldResult } from "../scaffold/types.js";

export function scaffoldProject(options: ScaffoldOptions): ScaffoldResult {
  const report = analyzeProject(options.targetDir);
  if (!report.isElectronProject) {
    throw new Error(
      `Target directory is not an Electron project: ${report.project.targetDir}`
    );
  }
  return runScaffold(report, options);
}

export function renderScaffoldResult(result: ScaffoldResult): string {
  const lines: string[] = [];
  lines.push("bye-electron scaffold");
  lines.push("=".repeat(64));
  lines.push(`App          : ${result.appName} (crate: ${result.crateName})`);
  lines.push(`Identifier   : ${result.identifier}`);
  lines.push(`Target       : ${result.targetDir}`);
  lines.push(`Plugins (${result.plugins.length}) : ${result.plugins.join(", ") || "(core only)"}`);
  lines.push(`Commands (${result.ipcCommands.length}): ${result.ipcCommands.slice(0, 8).join(", ")}${result.ipcCommands.length > 8 ? ", ..." : ""}`);
  if (result.autoPortedCommands.length > 0 || result.autoPortedSubActions > 0) {
    const parts: string[] = [];
    if (result.autoPortedCommands.length > 0) {
      parts.push(`${result.autoPortedCommands.length} command(s)`);
    }
    if (result.autoPortedSubActions > 0) {
      parts.push(`${result.autoPortedSubActions} sub-action(s)`);
    }
    lines.push(`Auto-ported  : ${parts.join(" + ")} lowered deterministically to Rust`);
  }
  lines.push(`Bridge       : ${result.bridgeNamespaces.map((n) => `window.${n}`).join(", ") || "(none)"}`);
  lines.push("-".repeat(64));
  for (const f of result.files) {
    const note = f.reason ? ` (${f.reason})` : "";
    lines.push(`  [${f.action.toUpperCase().padEnd(11)}] ${f.relPath}${note}`);
  }
  lines.push("=".repeat(64));
  return lines.join("\n") + "\n";
}

export type { GeneratedFile, ScaffoldOptions, ScaffoldResult } from "../scaffold/types.js";
