import { lineNumberAt, type ScannedFile } from "./files.js";
import type { ApiMapping, Difficulty, SourceLocation } from "./types.js";

interface ApiRule {
  api: string;
  category: "electron" | "node" | "package";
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
    pattern: /\bMenu\.(buildFromTemplate|setApplicationMenu|getApplicationMenu)/g,
    tauriTarget: "tauri::menu::MenuBuilder",
    tauriPlugin: null,
    capabilities: ["core:menu:default"],
    difficulty: "medium",
    note: "Port Electron menu templates to Tauri v2 native MenuBuilder.",
  },
  {
    api: "electron.autoUpdater",
    category: "electron",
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
    pattern: /\bprotocol\.(handle|registerFileProtocol|registerBufferProtocol|registerSchemesAsPrivileged)/g,
    tauriTarget: "tauri::Builder::register_uri_scheme_protocol",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Custom protocol handlers require manual porting to Tauri URI scheme protocols.",
  },
  {
    api: "electron.session",
    category: "electron",
    pattern: /\bsession\.(defaultSession|fromPartition)|\.webRequest\.onBefore/g,
    tauriTarget: "Custom Rust HTTP proxy / tauri-plugin-http",
    tauriPlugin: "tauri-plugin-http",
    capabilities: ["http:default"],
    difficulty: "hard",
    note: "Chromium session/webRequest interception has no 1:1 WebView API; route via Rust commands.",
  },
];

const NODE_BUILTIN_RULES: ApiRule[] = [
  {
    api: "node:fs",
    category: "node",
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
    pkg: "serialport",
    tauriTarget: "Rust `serialport` crate",
    tauriPlugin: null,
    capabilities: [],
    difficulty: "hard",
    note: "Native serial I/O must move to Rust serialport crate.",
    isHardNativeAddon: true,
  },
];

export interface ApiScanResult {
  mappings: ApiMapping[];
  hardNativePackages: string[];
}

export function scanApisAndPackages(
  files: ScannedFile[],
  allDependencies: Record<string, string>
): ApiScanResult {
  const mappings: ApiMapping[] = [];
  const hardNativePackages: string[] = [];

  for (const rule of [...ELECTRON_API_RULES, ...NODE_BUILTIN_RULES]) {
    const locations: SourceLocation[] = [];
    for (const file of files) {
      for (const match of file.content.matchAll(rule.pattern)) {
        locations.push({
          file: file.relPath,
          line: lineNumberAt(file.content, match.index ?? 0),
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

  return { mappings, hardNativePackages };
}
