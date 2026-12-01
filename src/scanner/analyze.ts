import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { scanApisAndPackages } from "./apis.js";
import { extractBuilderConfig } from "./builder.js";
import { collectSourceFiles, lineNumberAt, type ScannedFile } from "./files.js";
import { extractIpcAndBridge } from "./ipc.js";
import type {
  MigrationStep,
  ProjectMeta,
  ReadinessScore,
  RiskFinding,
  ScanReport,
  SourceLocation,
} from "./types.js";

interface RawPackageJson {
  name?: string;
  version?: string;
  main?: string;
  build?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function detectPackageManager(rootDir: string): ProjectMeta["packageManager"] {
  if (existsSync(resolve(rootDir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(resolve(rootDir, "yarn.lock"))) return "yarn";
  if (existsSync(resolve(rootDir, "bun.lock")) || existsSync(resolve(rootDir, "bun.lockb"))) {
    return "bun";
  }
  return "npm";
}

function detectFrontendFramework(deps: Record<string, string>): string {
  if (deps["react"] || deps["react-dom"]) return "React";
  if (deps["vue"]) return "Vue";
  if (deps["svelte"]) return "Svelte";
  if (deps["solid-js"]) return "Solid";
  if (deps["@angular/core"]) return "Angular";
  if (deps["preact"]) return "Preact";
  return "Vanilla HTML/JS";
}

function detectBundler(deps: Record<string, string>): string {
  if (deps["electron-vite"]) return "electron-vite";
  if (deps["vite-plugin-electron"] || deps["vite"]) return "Vite";
  if (deps["next"]) return "Next.js";
  if (deps["@electron-forge/cli"] && deps["webpack"]) return "Electron Forge + Webpack";
  if (deps["@electron-forge/cli"]) return "Electron Forge";
  if (deps["webpack"]) return "Webpack";
  if (deps["esbuild"]) return "esbuild";
  if (deps["parcel"]) return "Parcel";
  return "None / Static";
}

function detectPreloadFiles(files: ScannedFile[]): string[] {
  const preloads = new Set<string>();
  for (const file of files) {
    const lower = file.relPath.toLowerCase();
    if (
      lower.includes("preload") ||
      /\bcontextBridge\.exposeInMainWorld\b/.test(file.content)
    ) {
      preloads.add(file.relPath);
    }
  }
  return [...preloads].sort();
}

function findPatternLocations(
  files: ScannedFile[],
  hint: string,
  re: RegExp
): SourceLocation[] {
  const locs: SourceLocation[] = [];
  for (const file of files) {
    if (!file.content.includes(hint)) continue;
    for (const m of file.content.matchAll(re)) {
      locs.push({
        file: file.relPath,
        line: lineNumberAt(file, m.index ?? 0),
      });
    }
  }
  return locs;
}

function computeReadiness(
  isElectronProject: boolean,
  risks: RiskFinding[],
  hardApiCount: number,
  channelCount: number
): ReadinessScore {
  if (!isElectronProject) {
    return {
      score: 0,
      grade: "F",
      verdict: "Not an Electron project (no electron dependency or imports found).",
      deductions: [{ reason: "No Electron runtime detected", points: 100 }],
    };
  }

  let score = 100;
  const deductions: Array<{ reason: string; points: number }> = [];

  for (const risk of risks) {
    score -= risk.penalty;
    deductions.push({ reason: risk.message, points: risk.penalty });
  }

  if (hardApiCount > 0) {
    const pts = Math.min(20, hardApiCount * 8);
    score -= pts;
    deductions.push({
      reason: `${hardApiCount} hard-to-port Electron/Node API(s) (e.g. session/protocol/native addon)`,
      points: pts,
    });
  }

  if (channelCount > 30) {
    const pts = Math.min(15, Math.floor((channelCount - 30) / 5) * 3);
    if (pts > 0) {
      score -= pts;
      deductions.push({
        reason: `Large IPC surface (${channelCount} channels)`,
        points: pts,
      });
    }
  }

  score = Math.max(0, Math.min(100, score));
  const grade: ReadinessScore["grade"] =
    score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";

  const verdict =
    grade === "A"
      ? "Ideal candidate for fast, piece-by-piece Tauri v2 migration."
      : grade === "B"
        ? "Strong candidate; minor refactors needed before full parity."
        : grade === "C"
          ? "Feasible with moderate refactoring around flagged risks."
          : grade === "D"
            ? "Challenging migration; resolve high-severity blockers first."
            : "Heavy Electron coupling; consider incremental refactor before porting.";

  return { score, grade, verdict, deductions };
}

export function analyzeProject(targetDir: string): ScanReport {
  const absDir = resolve(targetDir);
  const pkgPath = resolve(absDir, "package.json");
  const hasPackageJson = existsSync(pkgPath);

  let pkg: RawPackageJson = {};
  if (hasPackageJson) {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as RawPackageJson;
    } catch {
      pkg = {};
    }
  }

  const allDeps: Record<string, string> = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
  };
  const electronVersion = allDeps["electron"] ?? null;

  const files = collectSourceFiles(absDir);
  const hasElectronImport = files.some((f) =>
    /^[ \t]*(?:import\s+[\s\S]{1,200}?\s+from\s+['"]electron['"]|(?:const|let|var)\s+[^;\n]+=\s*require\s*\(\s*['"]electron['"]\s*\))/m.test(
      f.content
    )
  );
  const isElectronProject = Boolean(electronVersion) || hasElectronImport;

  const ipc = extractIpcAndBridge(files);
  const apiScan = scanApisAndPackages(files, allDeps);
  const builderConfig = extractBuilderConfig(absDir, pkg.build);

  const risks: RiskFinding[] = [];

  const nodeIntLocs = findPatternLocations(
    files,
    "nodeIntegration",
    /\bnodeIntegration\s*:\s*true\b/g
  );
  if (nodeIntLocs.length > 0) {
    risks.push({
      id: "node-integration-true",
      severity: "high",
      penalty: 25,
      message: "nodeIntegration: true detected - renderer code may directly use Node.js APIs.",
      locations: nodeIntLocs,
    });
  }

  const ctxIsoLocs = findPatternLocations(
    files,
    "contextIsolation",
    /\bcontextIsolation\s*:\s*false\b/g
  );
  if (ctxIsoLocs.length > 0) {
    risks.push({
      id: "context-isolation-false",
      severity: "high",
      penalty: 15,
      message: "contextIsolation: false detected - preload bridge boundary is not isolated.",
      locations: ctxIsoLocs,
    });
  }

  const remoteLocs = [
    ...findPatternLocations(files, "enableRemoteModule", /\benableRemoteModule\s*:\s*true\b/g),
    ...findPatternLocations(files, "@electron/remote", /@electron\/remote/g),
  ];
  if (Object.prototype.hasOwnProperty.call(allDeps, "@electron/remote")) {
    remoteLocs.unshift({ file: "package.json", line: 1 });
  }
  if (remoteLocs.length > 0) {
    risks.push({
      id: "electron-remote",
      severity: "high",
      penalty: 20,
      message: "@electron/remote usage detected - synchronous remote proxies must become async IPC.",
      locations: remoteLocs,
    });
  }

  const sendSyncChannels = ipc.channels.filter((c) => c.kind === "sendSync");
  if (sendSyncChannels.length > 0) {
    risks.push({
      id: "ipc-send-sync",
      severity: "medium",
      penalty: 10,
      message: `${sendSyncChannels.length} synchronous ipcRenderer.sendSync channel(s) must become async invoke().`,
      locations: sendSyncChannels.flatMap((c) => c.rendererCalls),
    });
  }

  if (ipc.dynamicWarnings.length > 0) {
    risks.push({
      id: "dynamic-ipc",
      severity: "medium",
      penalty: 8,
      message: `${ipc.dynamicWarnings.length} dynamic ipcMain channel registration(s) need runtime recording.`,
      locations: ipc.dynamicWarnings,
    });
  }

  const unmatchedCount = ipc.channels.filter(
    (c) => !c.matched && c.mainHandlers.length > 0
  ).length;
  if (unmatchedCount > 0) {
    risks.push({
      id: "unmatched-ipc",
      severity: "low",
      penalty: 3,
      message: `${unmatchedCount} ipcMain handler(s) had no literal ipcRenderer call detected (possible wrapper or dead code).`,
      locations: ipc.channels
        .filter((c) => !c.matched && c.mainHandlers.length > 0)
        .flatMap((c) => c.mainHandlers),
    });
  }

  const plugins = new Set<string>();
  const capabilities = new Set<string>(["core:default"]);
  for (const m of apiScan.mappings) {
    if (m.tauriPlugin) plugins.add(m.tauriPlugin);
    for (const cap of m.capabilities) capabilities.add(cap);
  }

  const hardApiCount = apiScan.mappings.filter((m) => m.difficulty === "hard").length;
  const readiness = computeReadiness(
    isElectronProject,
    risks,
    hardApiCount,
    ipc.channels.length
  );

  const steps: MigrationStep[] = [];
  if (isElectronProject) {
    let order = 1;
    steps.push({
      order: order++,
      phase: "scaffold",
      title: "Generate Tauri v2 scaffold and capabilities",
      detail: `Create src-tauri/ with capabilities: ${[...capabilities].sort().join(", ")}`,
      target: "src-tauri/",
      difficulty: "easy",
    });

    if (plugins.size > 0) {
      steps.push({
        order: order++,
        phase: "plugins",
        title: `Install ${plugins.size} official Tauri v2 plugin(s)`,
        detail: [...plugins].sort().join(", "),
        target: "src-tauri/Cargo.toml",
        difficulty: "easy",
      });
    }

    const namespaces = [...new Set(ipc.bridgeBindings.map((b) => b.namespace))];
    if (namespaces.length > 0) {
      steps.push({
        order: order++,
        phase: "bridge",
        title: `Generate frontend shim for window.${namespaces.join(", window.")}`,
        detail: `Map ${ipc.bridgeBindings.length} preload bridge method(s) to Tauri invoke() so existing UI boots untouched.`,
        target: "src/bye-electron-shim.ts",
        difficulty: "easy",
      });
    }

    for (const ch of ipc.channels) {
      const bridgeLabel =
        ch.bridgeMethods.length > 0 ? ` (${ch.bridgeMethods.join(", ")})` : "";
      steps.push({
        order: order++,
        phase: "ipc",
        title: `Port IPC "${ch.channel}" -> #[tauri::command] ${ch.rustCommand}`,
        detail: `Handler: ${ch.mainHandlers[0] ? `${ch.mainHandlers[0].file}:${ch.mainHandlers[0].line}` : "renderer-only"}${bridgeLabel}`,
        target: ch.rustCommand,
        difficulty: ch.kind === "sendSync" ? "medium" : "easy",
      });
    }

    steps.push({
      order: order++,
      phase: "verify",
      title: "Replay recorded IPC calls and benchmark Electron vs Tauri",
      detail: "Verify 100% IPC parity, visual diff, idle RAM, bundle size, and cold launch speed.",
      target: ".bye-electron/recordings.json",
      difficulty: "easy",
    });
  }

  return {
    schemaVersion: "0.1",
    generatedAt: new Date().toISOString(),
    project: {
      targetDir: absDir,
      hasPackageJson,
      appName: pkg.name ?? null,
      appVersion: pkg.version ?? null,
      electronVersion,
      packageManager: detectPackageManager(absDir),
      frontendFramework: detectFrontendFramework(allDeps),
      bundler: detectBundler(allDeps),
      mainEntry: pkg.main ?? null,
      preloadFiles: detectPreloadFiles(files),
      scannedFiles: files.length,
    },
    isElectronProject,
    readiness,
    ipcChannels: ipc.channels,
    dynamicIpcWarnings: ipc.dynamicWarnings,
    bridgeBindings: ipc.bridgeBindings,
    apiMappings: apiScan.mappings,
    customSchemes: apiScan.customSchemes,
    builderConfig,
    recommendedPlugins: [...plugins].sort(),
    recommendedCapabilities: [...capabilities].sort(),
    risks,
    steps,
  };
}
