import { lineNumberAt, type ScannedFile } from "./files.js";
import type { ApiMapping, Difficulty, SourceLocation } from "./types.js";

interface ApiRule {
  api: string;
  category: "electron" | "node" | "package";
  hint: string;
  pattern: RegExp;
  tauriTarget: string;
  tauriPlugin: string | null;
  capabilities: string[];
  difficulty: Difficulty;
  note: string;
}

const ELECTRON_API_RULES: ApiRule[] = [
  {
    api: "electron.dialog",
    category: "electron",
    hint: "dialog.",
    pattern: /\bdialog\.(showOpenDialog|showSaveDialog|showMessageBox|showErrorBox)/g,
    tauriTarget: "tauri-plugin-dialog",
    tauriPlugin: "tauri-plugin-dialog",
    capabilities: ["dialog:default"],
    difficulty: "easy",
    note: "Direct 1:1 replacement via official Tauri v2 dialog plugin.",
  },
  {
    api: "electron.clipboard",
    category: "electron",
    hint: "clipboard.",
    pattern: /\bclipboard\.(readText|writeText|readHTML|writeHTML|readImage|writeImage|clear)/g,
    tauriTarget: "tauri-plugin-clipboard-manager",
    tauriPlugin: "tauri-plugin-clipboard-manager",
    capabilities: ["clipboard-manager:allow-read-text", "clipboard-manager:allow-write-text"],
    difficulty: "easy",
    note: "Replace with tauri-plugin-clipboard-manager.",
  },
  {
    api: "electron.shell",
    category: "electron",
    hint: "shell.",
    pattern: /\bshell\.(openExternal|openPath|showItemInFolder|trashItem)/g,
    tauriTarget: "tauri-plugin-opener",
    tauriPlugin: "tauri-plugin-opener",
    capabilities: ["opener:default"],
    difficulty: "easy",
    note: "Use tauri-plugin-opener for external URLs and local files.",
  },
  {
    api: "electron.app.getPath",
    category: "electron",
    hint: "getPath",
    pattern: /\bapp\.getPath\s*\(/g,
    tauriTarget: "tauri::Manager::path() (PathResolver)",
    tauriPlugin: null,
    capabilities: ["core:path:default"],
    difficulty: "easy",
    note: "Map app.getPath('userData' | 'downloads' | 'documents') to app.path().app_data_dir() etc.",
  },
  {
    api: "electron.Notification",
    category: "electron",
    hint: "Notification",
    pattern: /\bnew\s+Notification\s*\(|\bNotification\.isSupported\b/g,
    tauriTarget: "tauri-plugin-notification",
    tauriPlugin: "tauri-plugin-notification",
    capabilities: ["notification:default"],
    difficulty: "easy",
    note: "Direct replacement via official tauri-plugin-notification.",
  },
  {
    api: "electron.globalShortcut",
    category: "electron",
    hint: "globalShortcut",
    pattern: /\bglobalShortcut\.(register|unregister|isRegistered)/g,
    tauriTarget: "tauri-plugin-global-shortcut",
    tauriPlugin: "tauri-plugin-global-shortcut",
    capabilities: ["global-shortcut:default"],
    difficulty: "easy",
    note: "Replace with tauri-plugin-global-shortcut.",
  },
  {
    api: "electron.Tray",
    category: "electron",
    hint: "Tray",
    pattern: /\bnew\s+Tray\s*\(/g,
    tauriTarget: "tauri::tray::TrayIconBuilder",
    tauriPlugin: null,
    capabilities: ["core:tray:default"],
    difficulty: "medium",
    note: "Built into Tauri v2 core (enable 'tray-icon' Cargo feature).",
  },
  {
    api: "electron.Menu",
    category: "electron",
    hint: "Menu",
    pattern: /\b(?:Menu|menu)\.(buildFromTemplate|setApplicationMenu|getApplicationMenu)/g,
    tauriTarget: "tauri::menu::MenuBuilder",
    tauriPlugin: null,
    capabilities: ["core:menu:default"],
    difficulty: "medium",
    note: "Port Electron menu templates to Tauri v2 native MenuBuilder.",
  },
  {
    api: "electron.autoUpdater",
    category: "electron",
    hint: "autoUpdater",
    pattern: /\bautoUpdater\.(checkForUpdates|quitAndInstall|setFeedURL)/g,
    tauriTarget: "tauri-plugin-updater",
    tauriPlugin: "tauri-plugin-updater",
    capabilities: ["updater:default"],
    difficulty: "medium",
    note: "Replace with signed updates via tauri-plugin-updater.",
  },
  {
    api: "electron.nativeTheme",
    category: "electron",
    hint: "nativeTheme",
    pattern: /\bnativeTheme\.(shouldUseDarkColors|themeSource|on)/g,
    tauriTarget: "window.theme() / prefers-color-scheme",
    tauriPlugin: null,
    capabilities: ["core:window:default"],
    difficulty: "easy",
    note: "Use WebviewWindow::theme() or CSS prefers-color-scheme.",
  },
  {
    api: "electron.screen",
    category: "electron",
    hint: "screen.",
    pattern: /\bscreen\.(getPrimaryDisplay|getAllDisplays|getCursorScreenPoint)/g,
    tauriTarget: "window.current_monitor() / available_monitors()",
    tauriPlugin: null,
    capabilities: ["core:window:default"],
    difficulty: "medium",
    note: "Use Tauri v2 Window monitor APIs.",
  },
  {
    api: "electron.safeStorage",
    category: "electron",
    hint: "safeStorage",
    pattern: /\bsafeStorage\.(encryptString|decryptString|isEncryptionAvailable)/g,
    tauriTarget: "keyring crate (OS keychain)",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Replace with Rust `keyring` crate for Windows Credential Manager / macOS Keychain.",
  },
  {
    api: "electron.protocol",
    category: "electron",
    hint: "protocol.",
    pattern: /\bprotocol\.(handle|registerFileProtocol|registerBufferProtocol|registerStringProtocol|registerStreamProtocol|registerSchemesAsPrivileged)/g,
    tauriTarget: "tauri::Builder::register_uri_scheme_protocol",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Scaffold generates register_uri_scheme_protocol handlers in src-tauri/src/lib.rs.",
  },
  {
    api: "electron.BrowserView",
    category: "electron",
    hint: "View",
    pattern: /\bnew\s+(?:BrowserView|WebContentsView)\s*\(/g,
    tauriTarget: "tauri::webview::WebviewBuilder (multi-webview)",
    tauriPlugin: null,
    capabilities: ["core:webview:default"],
    difficulty: "hard",
    note: "Multi-webview embedding maps to Tauri v2 Window::add_child with Cargo feature 'unstable'.",
  },
  {
    api: "electron.app.singleInstance",
    category: "electron",
    hint: "requestSingleInstanceLock",
    pattern: /\bapp\.requestSingleInstanceLock\s*\(/g,
    tauriTarget: "tauri-plugin-single-instance",
    tauriPlugin: "tauri-plugin-single-instance",
    capabilities: [],
    difficulty: "easy",
    note: "Replace with tauri-plugin-single-instance in src-tauri/src/lib.rs.",
  },
];

const NODE_BUILTIN_RULES: ApiRule[] = [
  {
    api: "node:fs",
    category: "node",
    hint: "fs",
    pattern: /from\s+['"](?:node:)?fs(?:\/promises)?['"]|require\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/g,
    tauriTarget: "std::fs / tauri-plugin-fs",
    tauriPlugin: "tauri-plugin-fs",
    capabilities: ["fs:default"],
    difficulty: "easy",
    note: "Move file operations into Rust #[tauri::command] using std::fs or tauri-plugin-fs.",
  },
  {
    api: "node:child_process",
    category: "node",
    hint: "child_process",
    pattern: /from\s+['"](?:node:)?child_process['"]|require\s*\(\s*['"](?:node:)?child_process['"]\s*\)/g,
    tauriTarget: "std::process::Command / tauri-plugin-shell",
    tauriPlugin: "tauri-plugin-shell",
    capabilities: ["shell:allow-execute"],
    difficulty: "medium",
    note: "Port spawned commands to Rust std::process::Command or scoped tauri-plugin-shell sidecars.",
  },
  {
    api: "node:os",
    category: "node",
    hint: "os",
    pattern: /from\s+['"](?:node:)?os['"]|require\s*\(\s*['"](?:node:)?os['"]\s*\)/g,
    tauriTarget: "tauri-plugin-os / std::env::consts",
    tauriPlugin: "tauri-plugin-os",
    capabilities: ["os:default"],
    difficulty: "easy",
    note: "Replace platform/arch queries with tauri-plugin-os or std::env::consts.",
  },
  {
    api: "node:crypto",
    category: "node",
    hint: "crypto",
    pattern: /from\s+['"](?:node:)?crypto['"]|require\s*\(\s*['"](?:node:)?crypto['"]\s*\)/g,
    tauriTarget: "Web Crypto API / Rust sha2 & rand crates",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "easy",
    note: "Use browser Web Crypto API in frontend or Rust crypto crates in backend.",
  },
];

interface PackageRule {
  pkg: string;
  tauriTarget: string;
  tauriPlugin: string | null;
  capabilities: string[];
  difficulty: Difficulty;
  note: string;
  isHardNativeAddon?: boolean;
}

const PACKAGE_RULES: PackageRule[] = [
  {
    pkg: "electron-store",
    tauriTarget: "tauri-plugin-store",
    tauriPlugin: "tauri-plugin-store",
    capabilities: ["store:default"],
    difficulty: "easy",
    note: "Direct 1:1 JSON key-value store replacement via tauri-plugin-store.",
  },
  {
    pkg: "electron-updater",
    tauriTarget: "tauri-plugin-updater",
    tauriPlugin: "tauri-plugin-updater",
    capabilities: ["updater:default"],
    difficulty: "medium",
    note: "Replace with tauri-plugin-updater.",
  },
  {
    pkg: "electron-log",
    tauriTarget: "tauri-plugin-log",
    tauriPlugin: "tauri-plugin-log",
    capabilities: ["log:default"],
    difficulty: "easy",
    note: "Replace with tauri-plugin-log.",
  },
  {
    pkg: "electron-window-state",
    tauriTarget: "tauri-plugin-window-state",
    tauriPlugin: "tauri-plugin-window-state",
    capabilities: ["window-state:default"],
    difficulty: "easy",
    note: "Direct replacement via tauri-plugin-window-state.",
  },
  {
    pkg: "electron-context-menu",
    tauriTarget: "tauri::menu::MenuBuilder (context menu)",
    tauriPlugin: null,
    capabilities: ["core:menu:default"],
    difficulty: "easy",
    note: "Replace with Tauri v2 native context menu or standard WebView menu.",
  },
  {
    pkg: "@electron/remote",
    tauriTarget: "Explicit #[tauri::command] IPC",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Synchronous remote object proxying must be refactored into async Tauri commands.",
    isHardNativeAddon: true,
  },
  {
    pkg: "better-sqlite3",
    tauriTarget: "tauri-plugin-sql / rusqlite crate",
    tauriPlugin: "tauri-plugin-sql",
    capabilities: ["sql:default"],
    difficulty: "medium",
    note: "Replace native Node SQLite addon with tauri-plugin-sql or rusqlite in Rust.",
  },
  {
    pkg: "sqlite3",
    tauriTarget: "tauri-plugin-sql / rusqlite crate",
    tauriPlugin: "tauri-plugin-sql",
    capabilities: ["sql:default"],
    difficulty: "medium",
    note: "Replace native Node SQLite addon with tauri-plugin-sql or rusqlite in Rust.",
  },
  {
    pkg: "keytar",
    tauriTarget: "Rust `keyring` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Replace native keychain addon with Rust keyring crate.",
  },
  {
    pkg: "node-pty",
    tauriTarget: "Rust `portable-pty` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace node-pty native addon with Rust portable-pty + Tauri channel streaming.",
    isHardNativeAddon: true,
  },
  {
    pkg: "sharp",
    tauriTarget: "Rust `image` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Replace sharp image processing with Rust image crate.",
  },
  {
    pkg: "ffi-napi",
    tauriTarget: "Direct Rust FFI / libloading crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Native FFI bindings must be rewritten in Rust.",
    isHardNativeAddon: true,
  },
  {
    pkg: "ws",
    tauriTarget: "tauri-plugin-websocket / tokio-tungstenite",
    tauriPlugin: "tauri-plugin-websocket",
    capabilities: ["websocket:default"],
    difficulty: "easy",
    note: "Use tauri-plugin-websocket (or native WebView WebSocket) for clients, tokio-tungstenite for local WS servers.",
  },
  {
    pkg: "socket.io-client",
    tauriTarget: "tauri-plugin-websocket / native WebSocket",
    tauriPlugin: "tauri-plugin-websocket",
    capabilities: ["websocket:default"],
    difficulty: "easy",
    note: "Runs in WebView directly or via tauri-plugin-websocket when custom headers/TLS are needed.",
  },
  {
    pkg: "socket.io",
    tauriTarget: "Rust tokio-tungstenite / axum ws + tauri-plugin-websocket",
    tauriPlugin: "tauri-plugin-websocket",
    capabilities: ["websocket:default"],
    difficulty: "medium",
    note: "Port main-process WebSocket server to Rust tokio-tungstenite or axum::extract::ws.",
  },
  {
    pkg: "reconnecting-websocket",
    tauriTarget: "tauri-plugin-websocket / native WebSocket",
    tauriPlugin: "tauri-plugin-websocket",
    capabilities: ["websocket:default"],
    difficulty: "easy",
    note: "Works directly in WebView or through tauri-plugin-websocket.",
  },
  {
    pkg: "serialport",
    tauriTarget: "Rust `serialport` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Native serial I/O must move to Rust serialport crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "chokidar",
    tauriTarget: "Rust `notify` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Replace file watcher with Rust notify crate + Tauri event emission.",
  },
  {
    pkg: "auto-launch",
    tauriTarget: "tauri-plugin-autostart",
    tauriPlugin: "tauri-plugin-autostart",
    capabilities: ["autostart:default"],
    difficulty: "easy",
    note: "Direct replacement via official tauri-plugin-autostart.",
  },
  {
    pkg: "usb",
    tauriTarget: "Rust `rusb` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace native USB bindings with Rust rusb crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "node-hid",
    tauriTarget: "Rust `hidapi` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace native HID bindings with Rust hidapi crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "robotjs",
    tauriTarget: "Rust `enigo` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace native desktop automation with Rust enigo crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "@nut-tree/nut-js",
    tauriTarget: "Rust `enigo` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace native desktop automation with Rust enigo crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "canvas",
    tauriTarget: "WebView HTML5 Canvas / Rust `tiny-skia` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Use browser HTML5 Canvas in WebView or Rust tiny-skia crate in backend.",
  },
  {
    pkg: "@napi-rs/canvas",
    tauriTarget: "WebView HTML5 Canvas / Rust `tiny-skia` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "medium",
    note: "Use browser HTML5 Canvas in WebView or Rust tiny-skia crate in backend.",
  },
  {
    pkg: "level",
    tauriTarget: "Rust `redb` / `sled` / `rocksdb` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace embedded LevelDB addon with Rust redb, sled, or rocksdb crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "leveldown",
    tauriTarget: "Rust `redb` / `sled` / `rocksdb` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Replace native LevelDB binding with Rust redb or rocksdb crate.",
    isHardNativeAddon: true,
  },
  {
    pkg: "bcrypt",
    tauriTarget: "Rust `bcrypt` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "easy",
    note: "Replace native bcrypt binding with pure-Rust bcrypt crate.",
  },
  {
    pkg: "argon2",
    tauriTarget: "Rust `argon2` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "easy",
    note: "Replace native argon2 binding with pure-Rust argon2 crate.",
  },
  {
    pkg: "adm-zip",
    tauriTarget: "Rust `zip` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "easy",
    note: "Replace JS zip library with Rust zip crate inside #[tauri::command].",
  },
];

function classifySessionUsage(files: ScannedFile[]): ApiMapping | null {
  const cspOnlyLocs: SourceLocation[] = [];
  const complexLocs: SourceLocation[] = [];
  const sessionRe = /\bsession\.(defaultSession|fromPartition)|\.webRequest\.(onHeadersReceived|onBeforeRequest|onBeforeSendHeaders)/g;

  for (const file of files) {
    if (!file.content.includes("session.") && !file.content.includes("webRequest")) {
      continue;
    }
    for (const match of file.content.matchAll(sessionRe)) {
      const idx = match.index ?? 0;
      const snippet = file.content.slice(idx, idx + 800);
      const loc: SourceLocation = {
        file: file.relPath,
        line: lineNumberAt(file, idx),
      };

      const isCspHeader =
        snippet.includes("onHeadersReceived") &&
        /Content-Security-Policy/i.test(snippet);
      const isFileSandbox =
        snippet.includes("onBeforeRequest") &&
        /file:\/\/\*/i.test(snippet);

      if (isCspHeader || isFileSandbox) {
        cspOnlyLocs.push(loc);
      } else {
        complexLocs.push(loc);
      }
    }
  }

  if (complexLocs.length > 0) {
    return {
      api: "electron.session",
      category: "electron",
      tauriTarget: "Custom Rust HTTP proxy / tauri-plugin-http",
      tauriPlugin: "tauri-plugin-http",
      capabilities: ["http:default"],
      difficulty: "hard",
      note: "Chromium session/webRequest interception has no 1:1 WebView API; route via Rust commands.",
      locations: [...complexLocs, ...cspOnlyLocs],
    };
  }

  if (cspOnlyLocs.length > 0) {
    return {
      api: "electron.session (CSP / file:// guard)",
      category: "electron",
      tauriTarget: "tauri.conf.json app.security.csp + built-in asset sandbox",
      tauriPlugin: null,
      capabilities: [],
      difficulty: "easy",
      note: "Only used for CSP headers or file:// isolation - handled natively by Tauri v2 security config.",
      locations: cspOnlyLocs,
    };
  }

  return null;
}

const STANDARD_SCHEMES = new Set(["http", "https", "file", "data", "blob", "ws", "wss", "mailto", "tel"]);

function extractCustomSchemes(files: ScannedFile[]): string[] {
  const schemes = new Set<string>();
  const directRe =
    /\bprotocol\.(?:handle|registerFileProtocol|registerBufferProtocol|registerStringProtocol|registerStreamProtocol|registerHttpProtocol)\s*\(\s*(['"`])([a-zA-Z][a-zA-Z0-9+.-]*)\1/g;
  const privilegedRe = /\bscheme\s*:\s*(['"`])([a-zA-Z][a-zA-Z0-9+.-]*)\1/g;

  for (const file of files) {
    if (!file.content.includes("protocol.")) continue;
    for (const m of file.content.matchAll(directRe)) {
      const s = m[2].toLowerCase();
      if (!STANDARD_SCHEMES.has(s)) schemes.add(s);
    }
    if (file.content.includes("registerSchemesAsPrivileged")) {
      for (const m of file.content.matchAll(privilegedRe)) {
        const s = m[2].toLowerCase();
        if (!STANDARD_SCHEMES.has(s)) schemes.add(s);
      }
    }
  }
  return [...schemes].sort();
}

export interface ApiScanResult {
  mappings: ApiMapping[];
  hardNativePackages: string[];
  customSchemes: string[];
}

export function scanApisAndPackages(
  files: ScannedFile[],
  allDependencies: Record<string, string>
): ApiScanResult {
  const mappings: ApiMapping[] = [];
  const hardNativePackages: string[] = [];
  const customSchemes = extractCustomSchemes(files);

  for (const rule of [...ELECTRON_API_RULES, ...NODE_BUILTIN_RULES]) {
    const locations: SourceLocation[] = [];
    for (const file of files) {
      if (!file.content.includes(rule.hint) && !(rule.api === "electron.Menu" && file.content.includes("menu."))) {
        continue;
      }
      for (const match of file.content.matchAll(rule.pattern)) {
        locations.push({
          file: file.relPath,
          line: lineNumberAt(file, match.index ?? 0),
        });
      }
    }
    if (locations.length > 0) {
      mappings.push({
        api: rule.api,
        category: rule.category,
        tauriTarget: rule.tauriTarget,
        tauriPlugin: rule.tauriPlugin,
        capabilities: [...rule.capabilities],
        difficulty: rule.difficulty,
        note: rule.note,
        locations,
      });
    }
  }

  const sessionMapping = classifySessionUsage(files);
  if (sessionMapping) {
    mappings.push(sessionMapping);
  }

  for (const rule of PACKAGE_RULES) {
    if (Object.prototype.hasOwnProperty.call(allDependencies, rule.pkg)) {
      if (rule.isHardNativeAddon) {
        hardNativePackages.push(rule.pkg);
      }
      mappings.push({
        api: `pkg:${rule.pkg}`,
        category: "package",
        tauriTarget: rule.tauriTarget,
        tauriPlugin: rule.tauriPlugin,
        capabilities: [...rule.capabilities],
        difficulty: rule.difficulty,
        note: rule.note,
        locations: [{ file: "package.json", line: 1 }],
      });
    }
  }

  return { mappings, hardNativePackages, customSchemes };
}
