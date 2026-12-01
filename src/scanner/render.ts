import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ScanReport } from "./types.js";

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

export function renderScanReport(report: ScanReport, planPath: string | null): string {
  const lines: string[] = [];
  const p = report.project;

  lines.push("bye-electron scan");
  lines.push("=".repeat(64));
  lines.push(`App          : ${p.appName ?? "unknown"} (${p.appVersion ?? "0.0.0"})`);
  lines.push(`Path         : ${p.targetDir}`);
  lines.push(`Electron     : ${p.electronVersion ?? "not detected"}`);
  lines.push(`Stack        : ${p.frontendFramework} | ${p.bundler} | ${p.packageManager}`);
  lines.push(`Entry        : main=${p.mainEntry ?? "none"} | preload=${p.preloadFiles.join(", ") || "none"}`);
  lines.push(`Scanned      : ${p.scannedFiles} source file(s)`);
  lines.push("-".repeat(64));
  lines.push(
    `Readiness    : ${report.readiness.score}/100 (Grade ${report.readiness.grade}) - ${report.readiness.verdict}`
  );

  if (!report.isElectronProject) {
    lines.push("=".repeat(64));
    return lines.join("\n") + "\n";
  }

  lines.push("");
  if (report.bridgeBindings.length > 0) {
    lines.push(`Preload Bridge Bindings (${report.bridgeBindings.length})`);
    for (const b of report.bridgeBindings) {
      const target = b.channel
        ? `-> "${b.channel}" (${b.kind})`
        : b.dynamicChannel
          ? `-> <dynamic channel> (${b.kind} dispatcher)`
          : `(${b.kind})`;
      lines.push(`  - window.${pad(`${b.namespace}.${b.method}`, 28)} ${target}`);
    }
    lines.push("");
  }

  lines.push(`IPC Channels (${report.ipcChannels.length})`);
  if (report.ipcChannels.length === 0) {
    lines.push("  (none detected)");
  } else {
    for (const ch of report.ipcChannels) {
      const status = ch.matched ? "matched" : "partial";
      const bridge = ch.bridgeMethods.length > 0 ? ` [${ch.bridgeMethods.join(", ")}]` : "";
      const subs =
        ch.subActions.length > 0
          ? ` {${ch.subActions.length} actions: ${ch.subActions.slice(0, 5).join(", ")}${ch.subActions.length > 5 ? ", ..." : ""}}`
          : "";
      lines.push(
        `  - ${pad(ch.channel, 22)} -> ${pad(ch.rustCommand, 20)} (${ch.kind}, ${status})${bridge}${subs}`
      );
    }
  }

  lines.push("");
  lines.push(`API & Package Mappings (${report.apiMappings.length})`);
  if (report.apiMappings.length === 0) {
    lines.push("  (none detected)");
  } else {
    for (const m of report.apiMappings) {
      lines.push(
        `  - ${pad(m.api, 22)} -> ${pad(m.tauriTarget, 34)} [${m.difficulty}]`
      );
    }
  }

  lines.push("");
  lines.push(`Recommended Tauri v2 Plugins (${report.recommendedPlugins.length})`);
  lines.push(
    report.recommendedPlugins.length > 0
      ? `  ${report.recommendedPlugins.join(", ")}`
      : "  (core only)"
  );

  lines.push(`Required Capabilities (${report.recommendedCapabilities.length})`);
  lines.push(`  ${report.recommendedCapabilities.join(", ")}`);

  if (report.customSchemes && report.customSchemes.length > 0) {
    lines.push(`Custom Schemes (${report.customSchemes.length})`);
    lines.push(`  ${report.customSchemes.join(", ")} -> tauri::Builder::register_uri_scheme_protocol`);
  }

  if (report.builderConfig) {
    const bc = report.builderConfig;
    const parts: string[] = [];
    if (bc.appId) parts.push(`appId=${bc.appId}`);
    if (bc.fileAssociations.length > 0) {
      const exts = bc.fileAssociations.flatMap((a) => a.ext.map((e) => `.${e}`));
      parts.push(`fileAssociations=${exts.join(",")}`);
    }
    if (bc.excludePatterns.length > 0) {
      parts.push(`${bc.excludePatterns.length} exclude rule(s)`);
    }
    lines.push(`Builder Config (${bc.source})`);
    lines.push(`  ${parts.join(" | ") || "detected"}`);
  }

  if (report.risks.length > 0) {
    lines.push("");
    lines.push(`Risks & Blockers (${report.risks.length})`);
    for (const r of report.risks) {
      const loc = r.locations[0] ? ` (${r.locations[0].file}:${r.locations[0].line})` : "";
      lines.push(`  [${r.severity.toUpperCase()} -${r.penalty}] ${r.message}${loc}`);
    }
  }

  lines.push("");
  lines.push(`Migration Plan: ${report.steps.length} ordered step(s)`);
  if (planPath) {
    lines.push(`Saved plan   : ${planPath}`);
  } else {
    lines.push("Tip          : pass --write to save .bye-electron/plan.json");
  }
  lines.push("=".repeat(64));

  return lines.join("\n") + "\n";
}

export function writeScanPlan(targetDir: string, report: ScanReport): string {
  const outDir = resolve(targetDir, ".bye-electron");
  mkdirSync(outDir, { recursive: true });
  const planPath = resolve(outDir, "plan.json");
  writeFileSync(planPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  return planPath;
}
