import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import type { ScanReport } from "../scanner/types.js";
import type { GeneratedFile, ScaffoldOptions, ScaffoldResult } from "./types.js";
import { generateFrontendShim } from "./bridge.js";
import { buildPlaceholderIco, buildPlaceholderPng } from "./icons.js";
import {
  extractHandlerBody,
  tryAutoPortHandler,
  tryAutoPortSubActions,
} from "./autoport.js";
import { buildReplayTestRs } from "./replay.js";

const PLUGIN_INIT_MAP: Record<string, { crateIdent: string; initExpr: string }> = {
  "tauri-plugin-autostart": {
    crateIdent: "tauri_plugin_autostart",
    initExpr: "tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None)",
  },
  "tauri-plugin-clipboard-manager": {
    crateIdent: "tauri_plugin_clipboard_manager",
    initExpr: "tauri_plugin_clipboard_manager::init()",
  },
  "tauri-plugin-dialog": {
    crateIdent: "tauri_plugin_dialog",
    initExpr: "tauri_plugin_dialog::init()",
  },
  "tauri-plugin-fs": {
    crateIdent: "tauri_plugin_fs",
    initExpr: "tauri_plugin_fs::init()",
  },
  "tauri-plugin-global-shortcut": {
    crateIdent: "tauri_plugin_global_shortcut",
    initExpr: "tauri_plugin_global_shortcut::Builder::new().build()",
  },
  "tauri-plugin-http": {
    crateIdent: "tauri_plugin_http",
    initExpr: "tauri_plugin_http::init()",
  },
  "tauri-plugin-log": {
    crateIdent: "tauri_plugin_log",
    initExpr: "tauri_plugin_log::Builder::default().build()",
  },
  "tauri-plugin-notification": {
    crateIdent: "tauri_plugin_notification",
    initExpr: "tauri_plugin_notification::init()",
  },
  "tauri-plugin-opener": {
    crateIdent: "tauri_plugin_opener",
    initExpr: "tauri_plugin_opener::init()",
  },
  "tauri-plugin-os": {
    crateIdent: "tauri_plugin_os",
    initExpr: "tauri_plugin_os::init()",
  },
  "tauri-plugin-shell": {
    crateIdent: "tauri_plugin_shell",
    initExpr: "tauri_plugin_shell::init()",
  },
  "tauri-plugin-single-instance": {
    crateIdent: "tauri_plugin_single_instance",
    initExpr: "tauri_plugin_single_instance::init(|_app, _args, _cwd| {})",
  },
  "tauri-plugin-sql": {
    crateIdent: "tauri_plugin_sql",
    initExpr: "tauri_plugin_sql::Builder::default().build()",
  },
  "tauri-plugin-store": {
    crateIdent: "tauri_plugin_store",
    initExpr: "tauri_plugin_store::Builder::default().build()",
  },
  "tauri-plugin-updater": {
    crateIdent: "tauri_plugin_updater",
    initExpr: "tauri_plugin_updater::Builder::new().build()",
  },
  "tauri-plugin-websocket": {
    crateIdent: "tauri_plugin_websocket",
    initExpr: "tauri_plugin_websocket::init()",
  },
  "tauri-plugin-window-state": {
    crateIdent: "tauri_plugin_window_state",
    initExpr: "tauri_plugin_window_state::Builder::default().build()",
  },
};

export function toCrateName(raw: string | null): string {
  const cleaned = (raw ?? "tauri_app")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "tauri_app";
  return /^[0-9]/.test(cleaned) ? `app_${cleaned}` : cleaned;
}

export function toIdentifier(raw: string | null): string {
  const slug = (raw ?? "app")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `com.byeelectron.${slug || "app"}`;
}

function guessFrontendDist(
  targetDir: string,
  mainEntry: string | null,
  explicit?: string
): string {
  if (explicit) return explicit;
  const candidates = [
    "dist",
    "build",
    "out/renderer",
    "src/renderer",
    "drawio/src/main/webapp",
    "public",
  ];
  for (const rel of candidates) {
    if (existsSync(resolve(targetDir, rel, "index.html"))) {
      return `../${rel}`;
    }
  }
  // Fallback: inspect mainEntry for loadFile/loadURL hints (e.g., uninitialized submodules)
  if (mainEntry) {
    const mainAbs = resolve(targetDir, mainEntry);
    if (existsSync(mainAbs)) {
      try {
        const src = readFileSync(mainAbs, "utf8");
        if (src.includes("drawio/src/main/webapp")) {
          return "../drawio/src/main/webapp";
        }
      } catch {
        // ignore
      }
    }
  }
  return "../dist";
}

function buildCargoToml(
  crateName: string,
  version: string,
  plugins: string[],
  hasTray: boolean
): string {
  const tauriFeatures = hasTray ? `["tray-icon"]` : `[]`;
  const pluginDeps = plugins
    .filter((p) => Object.prototype.hasOwnProperty.call(PLUGIN_INIT_MAP, p))
    .map((p) => `${p} = "2"`)
    .join("\n");

  return `[package]
name = "${crateName}"
version = "${version}"
description = "Migrated from Electron to Tauri v2 by bye-electron"
edition = "2021"

[lib]
name = "${crateName}_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = ${tauriFeatures} }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
${pluginDeps ? pluginDeps + "\n" : ""}
[dev-dependencies]
tauri = { version = "2", features = ["test"] }

[profile.release]
panic = "abort"
codegen-units = 1
lto = true
opt-level = "z"
strip = true
`;
}

function buildTauriConf(
  appName: string,
  version: string,
  identifier: string,
  frontendDist: string,
  plugins: string[],
  devUrl?: string,
  browserArgs?: string,
  builderConfig?: ScanReport["builderConfig"]
): string {
  const build: Record<string, unknown> = { frontendDist };
  if (devUrl) {
    build.devUrl = devUrl;
  }

  const win: Record<string, unknown> = {
    label: "main",
    title: appName,
    width: 1024,
    height: 700,
    resizable: true,
  };
  if (browserArgs) {
    win.additionalBrowserArgs = browserArgs;
  }

  const bundle: Record<string, unknown> = {
    active: true,
    targets: "all",
    icon: ["icons/icon.png", "icons/icon.ico"],
  };
  if (builderConfig && builderConfig.fileAssociations.length > 0) {
    bundle.fileAssociations = builderConfig.fileAssociations.map((a) => {
      const entry: Record<string, unknown> = { ext: a.ext };
      if (a.name) entry.name = a.name;
      if (a.description) entry.description = a.description;
      if (a.mimeType) entry.mimeType = a.mimeType;
      if (a.role) entry.role = a.role;
      return entry;
    });
  }

  const conf: Record<string, unknown> = {
    $schema: "https://schema.tauri.app/config/2",
    productName: appName,
    version,
    identifier,
    build,
    app: {
      withGlobalTauri: true,
      windows: [win],
      security: {
        csp: null,
      },
    },
    bundle,
  };
  if (plugins.includes("tauri-plugin-updater")) {
    conf.plugins = {
      updater: {
        pubkey: "",
        endpoints: [],
      },
    };
  }
  return JSON.stringify(conf, null, 2) + "\n";
}

function buildCapabilitiesJson(capabilities: string[]): string {
  const cap = {
    $schema: "../gen/schemas/desktop-schema.json",
    identifier: "default",
    description: "Default capabilities generated by bye-electron",
    windows: ["main"],
    permissions: capabilities,
  };
  return JSON.stringify(cap, null, 2) + "\n";
}

function buildCommandsRs(
  rootDir: string,
  report: ScanReport,
  plugins: string[],
  enableAutoPort: boolean
): { source: string; autoPortedCommands: string[]; autoPortedSubActions: number } {
  const pluginSet = new Set(plugins);
  const sourceCache = new Map<string, string>();
  const extraUses = new Set<string>();
  let needsAppHandleImport = false;
  let needsWebviewWindowImport = false;
  const autoPortedCommands: string[] = [];
  let autoPortedSubActions = 0;

  const fnBlocks: string[] = [
    "#[tauri::command]",
    "pub fn bye_electron_health() -> Value {",
    `    json!({ "ok": true, "runtime": "tauri-v2", "app": "${report.project.appName ?? "app"}" })`,
    "}",
    "",
  ];

  const seen = new Set<string>(["bye_electron_health"]);
  for (const ch of report.ipcChannels) {
    if (seen.has(ch.rustCommand)) continue;
    seen.add(ch.rustCommand);
    const origin = ch.mainHandlers[0]
      ? `${ch.mainHandlers[0].file}:${ch.mainHandlers[0].line}`
      : "renderer-only";

    if (ch.subActions.length > 0) {
      const subMatches = enableAutoPort
        ? tryAutoPortSubActions(rootDir, ch, pluginSet, sourceCache)
        : new Map();
      let subNeedsApp = false;
      let subNeedsWin = false;
      for (const m of subMatches.values()) {
        if (m.needsApp) subNeedsApp = true;
        if (m.needsWindow) subNeedsWin = true;
        for (const u of m.uses) extraUses.add(u);
      }
      if (subNeedsApp) needsAppHandleImport = true;
      if (subNeedsWin) needsWebviewWindowImport = true;
      autoPortedSubActions += subMatches.size;
      if (subMatches.size === ch.subActions.length) {
        autoPortedCommands.push(ch.rustCommand);
      }

      const needsRuntime = subNeedsApp || subNeedsWin;
      const generics = needsRuntime ? "<R: tauri::Runtime>" : "";
      const params: string[] = [];
      if (subNeedsApp) params.push("app: AppHandle<R>");
      if (subNeedsWin) params.push("window: WebviewWindow<R>");
      params.push("payload: Option<Value>");

      fnBlocks.push(
        subMatches.size === ch.subActions.length
          ? `// auto-ported by bye-electron from ${origin} (${subMatches.size}/${ch.subActions.length} actions)`
          : `// TODO(bye-electron): port remaining actions in "${ch.channel}" (${ch.kind}) from ${origin} (${subMatches.size}/${ch.subActions.length} auto-ported)`
      );
      fnBlocks.push(`// Multiplexed sub-actions (${ch.subActions.length}): ${ch.subActions.join(", ")}`);
      fnBlocks.push("#[tauri::command]");
      fnBlocks.push(`pub async fn ${ch.rustCommand}${generics}(${params.join(", ")}) -> Result<Value, String> {`);
      fnBlocks.push("    let action = payload");
      fnBlocks.push("        .as_ref()");
      fnBlocks.push(`        .and_then(|v| v.get("action").or_else(|| v.get("type")).or_else(|| v.get("cmd")))`);
      fnBlocks.push("        .and_then(|v| v.as_str())");
      fnBlocks.push(`        .unwrap_or("")`);
      fnBlocks.push("        .to_string();");
      fnBlocks.push("    match action.as_str() {");
      for (const act of ch.subActions) {
        const m = subMatches.get(act);
        if (m) {
          fnBlocks.push(`        // auto-ported by bye-electron (pattern: ${m.pattern})`);
          fnBlocks.push(`        ${JSON.stringify(act)} => {`);
          for (const line of m.armLines) {
            fnBlocks.push(`            ${line}`);
          }
          fnBlocks.push("        }");
        } else {
          fnBlocks.push(
            `        ${JSON.stringify(act)} => Err("UNIMPLEMENTED: ${ch.channel}.${act}".to_string()),`
          );
        }
      }
      fnBlocks.push(
        `        other => Err(format!("Unsupported ${ch.channel} action '{}'", other)),`
      );
      fnBlocks.push("    }");
      fnBlocks.push("}");
      fnBlocks.push("");
      continue;
    }

    const body = enableAutoPort ? extractHandlerBody(rootDir, ch, sourceCache) : null;
    const matched = body ? tryAutoPortHandler(body, pluginSet) : null;

    if (matched) {
      if (matched.needsApp) needsAppHandleImport = true;
      if (matched.needsWindow) needsWebviewWindowImport = true;
      for (const u of matched.uses) extraUses.add(u);
      autoPortedCommands.push(ch.rustCommand);

      const needsRuntime = matched.needsApp || matched.needsWindow;
      const generics = needsRuntime ? "<R: tauri::Runtime>" : "";
      const params: string[] = [];
      if (matched.needsApp) params.push("app: AppHandle<R>");
      if (matched.needsWindow) params.push("window: WebviewWindow<R>");
      params.push("payload: Option<Value>");

      fnBlocks.push(`// auto-ported by bye-electron from ${origin} (pattern: ${matched.pattern})`);
      fnBlocks.push("#[tauri::command]");
      fnBlocks.push(`pub async fn ${ch.rustCommand}${generics}(${params.join(", ")}) -> Result<Value, String> {`);
      for (const line of matched.bodyLines) {
        fnBlocks.push(`    ${line}`);
      }
      fnBlocks.push("}");
    } else {
      fnBlocks.push(`// TODO(bye-electron): port Electron channel "${ch.channel}" (${ch.kind}) from ${origin}`);
      fnBlocks.push("#[tauri::command]");
      fnBlocks.push(`pub async fn ${ch.rustCommand}(payload: Option<Value>) -> Result<Value, String> {`);
      fnBlocks.push(`    let _ = payload;`);
      fnBlocks.push(
        `    Err("UNIMPLEMENTED: port Electron IPC channel '${ch.channel}' from ${origin}".to_string())`
      );
      fnBlocks.push("}");
    }
    fnBlocks.push("");
  }

  const tauriImports: string[] = [];
  if (needsAppHandleImport) tauriImports.push("AppHandle");
  if (needsWebviewWindowImport) tauriImports.push("WebviewWindow");
  if (extraUses.has("use tauri::Manager;")) {
    extraUses.delete("use tauri::Manager;");
    tauriImports.push("Manager");
  }

  const headerLines: string[] = [
    "// Auto-generated by bye-electron scaffold.",
    "// Standard Electron handlers are auto-ported to Rust; port remaining TODO handlers and verify with `bye-electron verify`.",
    "",
    "use serde_json::{json, Value};",
  ];
  if (tauriImports.length === 1) {
    headerLines.push(`use tauri::${tauriImports[0]};`);
  } else if (tauriImports.length > 1) {
    headerLines.push(`use tauri::{${tauriImports.sort().join(", ")}};`);
  }
  for (const u of [...extraUses].sort()) {
    headerLines.push(u);
  }
  headerLines.push("");

  return {
    source: [...headerLines, ...fnBlocks].join("\n"),
    autoPortedCommands,
    autoPortedSubActions,
  };
}

function buildLibRs(report: ScanReport, plugins: string[]): string {
  const pluginCalls = plugins
    .filter((p) => Object.prototype.hasOwnProperty.call(PLUGIN_INIT_MAP, p))
    .map((p) => `        .plugin(${PLUGIN_INIT_MAP[p].initExpr})`)
    .join("\n");

  const protocolCalls = (report.customSchemes ?? [])
    .map(
      (scheme) => `        .register_uri_scheme_protocol(${JSON.stringify(scheme)}, |_ctx, request| {
            let uri = request.uri().to_string();
            tauri::http::Response::builder()
                .status(501)
                .header("content-type", "text/plain; charset=utf-8")
                .body(format!("TODO(bye-electron): port custom protocol '${scheme}://' handler for {}", uri).into_bytes())
                .unwrap()
        })`
    )
    .join("\n");

  const uniqueCmds: string[] = ["commands::bye_electron_health"];
  const seen = new Set<string>(["bye_electron_health"]);
  for (const ch of report.ipcChannels) {
    if (seen.has(ch.rustCommand)) continue;
    seen.add(ch.rustCommand);
    uniqueCmds.push(`commands::${ch.rustCommand}`);
  }

  return `pub mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
${pluginCalls ? pluginCalls + "\n" : ""}${protocolCalls ? protocolCalls + "\n" : ""}        .invoke_handler(tauri::generate_handler![
${uniqueCmds.map((c) => `            ${c},`).join("\n")}
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
`;
}

function buildMainRs(crateName: string): string {
  return `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ${crateName}_lib::run()
}
`;
}

function writeManagedFile(
  rootDir: string,
  relPath: string,
  content: string | Buffer,
  force: boolean,
  dryRun: boolean
): GeneratedFile {
  const absPath = resolve(rootDir, relPath);
  const exists = existsSync(absPath);
  if (exists && !force) {
    return { relPath, action: "skipped", reason: "already exists (use --force to overwrite)" };
  }
  if (!dryRun) {
    mkdirSync(dirname(absPath), { recursive: true });
    if (Buffer.isBuffer(content)) {
      writeFileSync(absPath, content);
    } else {
      writeFileSync(absPath, content, "utf8");
    }
  }
  return { relPath, action: exists ? "overwritten" : "created" };
}

export function runScaffold(report: ScanReport, options: ScaffoldOptions): ScaffoldResult {
  const rootDir = resolve(options.targetDir);
  const force = Boolean(options.force);
  const dryRun = Boolean(options.dryRun);

  const appName = report.builderConfig?.productName ?? report.project.appName ?? "tauri-app";
  const version = report.project.appVersion ?? "0.1.0";
  const crateName = toCrateName(report.project.appName ?? appName);
  const identifier = report.builderConfig?.appId ?? toIdentifier(appName);
  const frontendDist = guessFrontendDist(
    rootDir,
    report.project.mainEntry,
    options.frontendDist
  );
  const hasTray = report.apiMappings.some((m) => m.api === "electron.Tray");

  const plugins = report.recommendedPlugins.filter((p) =>
    Object.prototype.hasOwnProperty.call(PLUGIN_INIT_MAP, p)
  );
  const capabilities = report.recommendedCapabilities;

  const files: GeneratedFile[] = [];

  const toolchain = options.toolchain?.trim() || "stable";
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/rust-toolchain.toml",
      `[toolchain]\nchannel = ${JSON.stringify(toolchain)}\n`,
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/Cargo.toml",
      buildCargoToml(crateName, version, plugins, hasTray),
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/build.rs",
      `fn main() {\n    tauri_build::build()\n}\n`,
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/tauri.conf.json",
      buildTauriConf(
        appName,
        version,
        identifier,
        frontendDist,
        plugins,
        options.devUrl,
        options.browserArgs,
        report.builderConfig
      ),
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/capabilities/default.json",
      buildCapabilitiesJson(capabilities),
      force,
      dryRun
    )
  );
  const commandsBuild = buildCommandsRs(
    rootDir,
    report,
    plugins,
    !options.noAutoPort
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/src/commands.rs",
      commandsBuild.source,
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/src/lib.rs",
      buildLibRs(report, plugins),
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/src/main.rs",
      buildMainRs(crateName),
      force,
      dryRun
    )
  );
  files.push(
    writeManagedFile(
      rootDir,
      "src-tauri/tests/bye_electron_replay.rs",
      buildReplayTestRs(crateName, report.ipcChannels, commandsBuild.source, plugins),
      force,
      dryRun
    )
  );

  // Placeholder 32x32 PNG + ICO icons so tauri-build succeeds out of the box on Windows/macOS/Linux
  const iconPng = buildPlaceholderPng(32);
  const iconIco = buildPlaceholderIco(iconPng, 32);
  files.push(
    writeManagedFile(rootDir, "src-tauri/icons/icon.png", iconPng, force, dryRun)
  );
  files.push(
    writeManagedFile(rootDir, "src-tauri/icons/icon.ico", iconIco, force, dryRun)
  );

  // Generate frontend compatibility bridge shim (both in .bye-electron/bridge and inside frontendDist if present)
  const shimSource = generateFrontendShim(report);
  files.push(
    writeManagedFile(
      rootDir,
      ".bye-electron/bridge/electron-shim.js",
      shimSource,
      force,
      dryRun
    )
  );
  const absFrontendDist = resolve(rootDir, "src-tauri", frontendDist);
  if (existsSync(absFrontendDist)) {
    const relFrontendShim = relative(rootDir, resolve(absFrontendDist, "electron-shim.js"))
      .split("\\")
      .join("/");
    files.push(
      writeManagedFile(rootDir, relFrontendShim, shimSource, force, dryRun)
    );
  }

  // Save scan plan alongside scaffold
  files.push(
    writeManagedFile(
      rootDir,
      ".bye-electron/plan.json",
      JSON.stringify(report, null, 2) + "\n",
      true,
      dryRun
    )
  );

  const ipcCommands = [
    "bye_electron_health",
    ...new Set(report.ipcChannels.map((c) => c.rustCommand)),
  ];
  const bridgeNamespaces = [
    ...new Set(report.bridgeBindings.map((b) => b.namespace)),
  ];

  // Normalize relPaths for cross-platform output
  for (const f of files) {
    f.relPath = relative(rootDir, resolve(rootDir, f.relPath)).split("\\").join("/");
  }

  return {
    targetDir: rootDir,
    appName,
    crateName,
    identifier,
    plugins,
    capabilities,
    ipcCommands,
    autoPortedCommands: commandsBuild.autoPortedCommands,
    autoPortedSubActions: commandsBuild.autoPortedSubActions,
    bridgeNamespaces,
    files,
  };
}
