import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractBalancedBlock } from "../scanner/ipc.js";
import type { IpcChannel } from "../scanner/types.js";

export interface AutoPortMatch {
  pattern: string;
  needsApp: boolean;
  needsWindow: boolean;
  uses: string[];
  bodyLines: string[];
}

export interface AutoPortSubActionMatch {
  action: string;
  pattern: string;
  needsApp: boolean;
  needsWindow: boolean;
  uses: string[];
  armLines: string[];
}

function stripComments(source: string): string {
  // Preserve string literals ("https://...") and newlines while blanking // and /* */ comments
  return source.replace(
    /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (m) => {
      if (m.startsWith("//") || m.startsWith("/*")) {
        return m.replace(/[^\n]/g, " ");
      }
      return m;
    }
  );
}

function extractUntilClosingParen(source: string, startIdx: number): string {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  for (let i = startIdx; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return source.slice(startIdx, i).trim();
      depth--;
    }
  }
  return source.slice(startIdx, startIdx + 200).trim();
}

function lineOffset(source: string, targetLine: number): number {
  if (targetLine <= 1) return 0;
  let line = 1;
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      if (line === targetLine) return i + 1;
    }
  }
  return 0;
}

function extractNamedFunctionBody(code: string, fnName: string): string | null {
  const escaped = fnName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`\\b(?:async\\s+)?function\\s+${escaped}\\s*\\([^)]*\\)\\s*\\{`),
    new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s+)?(?:function\\s*)?\\([^)]*\\)\\s*(?:=>)?\\s*\\{`),
  ];
  for (const re of patterns) {
    const m = code.match(re);
    if (m && m.index !== undefined) {
      const braceIdx = m.index + m[0].length - 1;
      const block = extractBalancedBlock(code, braceIdx);
      if (block) return block;
    }
  }
  return null;
}

function getCleanSource(absPath: string, cache?: Map<string, string>): string | null {
  if (cache && cache.has(absPath)) {
    return cache.get(absPath)!;
  }
  if (!existsSync(absPath)) return null;
  try {
    const clean = stripComments(readFileSync(absPath, "utf8"));
    if (cache) cache.set(absPath, clean);
    return clean;
  } catch {
    return null;
  }
}

export function extractHandlerBody(
  rootDir: string,
  ch: IpcChannel,
  sourceCache?: Map<string, string>
): string | null {
  const loc = ch.mainHandlers[0];
  if (!loc) return null;
  const absPath = resolve(rootDir, loc.file);
  const code = getCleanSource(absPath, sourceCache);
  if (!code) return null;

  const start = lineOffset(code, loc.line);
  const windowSlice = code.slice(start, start + 300);

  // Match ipcMain.handle/on("channel", <handler>)
  const callMatch = windowSlice.match(
    /\bipcMain\.(?:handleOnce|handle|once|on)\s*\(\s*(['"`])[^'"`]+\1\s*,\s*/
  );
  if (!callMatch || callMatch.index === undefined) return null;

  const afterCommaIdx = start + callMatch.index + callMatch[0].length;
  const afterComma = code.slice(afterCommaIdx, afterCommaIdx + 240);

  // Case 1: Named function reference, e.g. ipcMain.on('toggleFullscreen', toggleFullscreen)
  const namedRef = afterComma.match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s*\)/);
  if (namedRef) {
    return extractNamedFunctionBody(code, namedRef[1]);
  }

  // Case 2: Inline arrow/function with block body `{ ... }`
  const inlineFn = afterComma.match(
    /^(?:async\s+)?(?:function\s*[A-Za-z0-9_$]*\s*\([^)]*\)|\([^)]*\)\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)\s*\{/
  );
  if (inlineFn) {
    const braceIdx = afterCommaIdx + inlineFn[0].length - 1;
    return extractBalancedBlock(code, braceIdx);
  }

  // Case 3: Concise single-expression arrow, e.g. (_e, url) => shell.openExternal(url)
  const concise = afterComma.match(
    /^(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>\s*/
  );
  if (concise) {
    const exprStart = afterCommaIdx + concise[0].length;
    const expr = extractUntilClosingParen(code, exprStart);
    if (expr) return `{ return ${expr}; }`;
  }

  return null;
}

function hasMultipleSideEffects(body: string): boolean {
  let count = 0;
  if (/\bshell\.openExternal\s*\(/.test(body)) count++;
  if (/\bclipboard\.(writeText|readText)\s*\(/.test(body)) count++;
  if (/\bdialog\.show(Open|Save|Message)Dialog\s*\(/.test(body)) count++;
  if (/\bfs(?:Prom)?\.(readFile|writeFile|unlink|readdir|mkdir|rename)\b/.test(body)) count++;
  if (/\bstore\.(get|set|delete)\s*\(/.test(body)) count++;
  return count > 1;
}

const APP_PATH_MAP: Record<string, string> = {
  documents: "document_dir",
  userData: "app_data_dir",
  home: "home_dir",
  desktop: "desktop_dir",
  downloads: "download_dir",
  temp: "temp_dir",
  appData: "app_config_dir",
  cache: "app_cache_dir",
};

export function tryAutoPortHandler(
  body: string,
  plugins: ReadonlySet<string>
): AutoPortMatch | null {
  if (!body || body.length > 1400 || hasMultipleSideEffects(body)) {
    return null;
  }

  // 1. shell.openExternal
  if (/\bshell\.openExternal\s*\(/.test(body) && plugins.has("tauri-plugin-opener")) {
    const httpsOnly = /startsWith\s*\(\s*['"`]https:\/\//.test(body);
    const schemeCheck = httpsOnly
      ? `url.starts_with("https://")`
      : `let lower = url.to_ascii_lowercase(); lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || lower.starts_with("tel:")`;
    return {
      pattern: "shell.openExternal",
      needsApp: true,
      needsWindow: false,
      uses: ["use tauri_plugin_opener::OpenerExt;"],
      bodyLines: [
        `let url = payload`,
        `    .as_ref()`,
        `    .and_then(|v| v.as_str().or_else(|| v.get("url").and_then(|u| u.as_str())))`,
        `    .unwrap_or("")`,
        `    .trim();`,
        `let allowed = { ${schemeCheck} };`,
        `if !allowed {`,
        `    return Ok(json!(false));`,
        `}`,
        `app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;`,
        `Ok(json!(true))`,
      ],
    };
  }

  // 2. clipboard.writeText
  if (
    /\bclipboard\.writeText\s*\(/.test(body) &&
    !/\bclipboard\.readText\s*\(/.test(body) &&
    plugins.has("tauri-plugin-clipboard-manager")
  ) {
    return {
      pattern: "clipboard.writeText",
      needsApp: true,
      needsWindow: false,
      uses: ["use tauri_plugin_clipboard_manager::ClipboardExt;"],
      bodyLines: [
        `let text = payload`,
        `    .as_ref()`,
        `    .and_then(|v| {`,
        `        v.as_str()`,
        `            .or_else(|| v.get("text").and_then(|t| t.as_str()))`,
        `            .or_else(|| v.get("data").and_then(|t| t.as_str()))`,
        `    })`,
        `    .unwrap_or("");`,
        `app.clipboard().write_text(text.to_string()).map_err(|e| e.to_string())?;`,
        `Ok(Value::Null)`,
      ],
    };
  }

  // 3. clipboard.readText
  if (
    /\bclipboard\.readText\s*\(/.test(body) &&
    !/\bclipboard\.writeText\s*\(/.test(body) &&
    plugins.has("tauri-plugin-clipboard-manager")
  ) {
    return {
      pattern: "clipboard.readText",
      needsApp: true,
      needsWindow: false,
      uses: ["use tauri_plugin_clipboard_manager::ClipboardExt;"],
      bodyLines: [
        `let _ = payload;`,
        `let text = app.clipboard().read_text().map_err(|e| e.to_string())?;`,
        `Ok(json!(text))`,
      ],
    };
  }

  // 4. app.getPath("<kind>")
  const getPathMatch = body.match(/\bapp\.getPath\s*\(\s*(['"`])([A-Za-z]+)\1\s*\)/);
  if (getPathMatch && APP_PATH_MAP[getPathMatch[2]] && !/\bpath\.join\s*\(/.test(body)) {
    const tauriMethod = APP_PATH_MAP[getPathMatch[2]];
    return {
      pattern: `app.getPath("${getPathMatch[2]}")`,
      needsApp: true,
      needsWindow: false,
      uses: ["use tauri::Manager;"],
      bodyLines: [
        `let _ = payload;`,
        `let dir = app.path().${tauriMethod}().map_err(|e| e.to_string())?;`,
        `Ok(json!(dir.to_string_lossy().to_string()))`,
      ],
    };
  }

  // 5. app.getVersion() / app.getName() / app.quit()
  if (/\bapp\.getVersion\s*\(\s*\)/.test(body)) {
    return {
      pattern: "app.getVersion",
      needsApp: true,
      needsWindow: false,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `Ok(json!(app.package_info().version.to_string()))`,
      ],
    };
  }
  if (/\bapp\.getName\s*\(\s*\)/.test(body)) {
    return {
      pattern: "app.getName",
      needsApp: true,
      needsWindow: false,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `Ok(json!(app.package_info().name.clone()))`,
      ],
    };
  }
  if (/\bapp\.(quit|exit)\s*\(/.test(body) && body.length < 220) {
    return {
      pattern: "app.quit",
      needsApp: true,
      needsWindow: false,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `app.exit(0);`,
        `Ok(Value::Null)`,
      ],
    };
  }

  // 6. Window fullscreen toggle / query / devtools / zoom reset / window controls
  if (/\.setFullScreen\s*\(\s*!.*\.isFullScreen\s*\(\s*\)\s*\)/.test(body)) {
    return {
      pattern: "window.toggleFullscreen",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `let next = !window.is_fullscreen().unwrap_or(false);`,
        `window.set_fullscreen(next).map_err(|e| e.to_string())?;`,
        `Ok(json!(next))`,
      ],
    };
  }
  if (/\.isFullScreen\s*\(\s*\)/.test(body) && !/\.setFullScreen\s*\(/.test(body)) {
    return {
      pattern: "window.isFullscreen",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `Ok(json!(window.is_fullscreen().unwrap_or(false)))`,
      ],
    };
  }
  if (/\.openDevTools\s*\(/.test(body)) {
    return {
      pattern: "window.openDevTools",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `#[cfg(debug_assertions)]`,
        `window.open_devtools();`,
        `let _ = window;`,
        `Ok(json!({ "ok": true }))`,
      ],
    };
  }
  if (/\.zoomFactor\s*=\s*1\b/.test(body)) {
    return {
      pattern: "window.resetZoom",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `let _ = window.set_zoom(1.0);`,
        `Ok(json!({ "zoomFactor": 1.0 }))`,
      ],
    };
  }
  if (/\.minimize\s*\(\s*\)/.test(body) && !/\.maximize\s*\(/.test(body)) {
    return {
      pattern: "window.minimize",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `let _ = window.minimize();`,
        `Ok(Value::Null)`,
      ],
    };
  }
  if (/\.maximize\s*\(\s*\)/.test(body) && !/\.minimize\s*\(/.test(body)) {
    return {
      pattern: "window.maximize",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `let _ = window.maximize();`,
        `Ok(Value::Null)`,
      ],
    };
  }
  if (/\.close\s*\(\s*\)/.test(body) && body.length < 220) {
    return {
      pattern: "window.close",
      needsApp: false,
      needsWindow: true,
      uses: [],
      bodyLines: [
        `let _ = payload;`,
        `let _ = window.close();`,
        `Ok(Value::Null)`,
      ],
    };
  }

  // 7. Pure path.dirname
  if (/\bpath\.dirname\s*\(/.test(body) && body.length < 260) {
    return {
      pattern: "path.dirname",
      needsApp: false,
      needsWindow: false,
      uses: ["use std::path::Path;"],
      bodyLines: [
        `let p = payload`,
        `    .as_ref()`,
        `    .and_then(|v| v.as_str().or_else(|| v.get("path").and_then(|x| x.as_str())))`,
        `    .ok_or_else(|| "missing path".to_string())?;`,
        `let parent = Path::new(p)`,
        `    .parent()`,
        `    .map(|d| d.to_string_lossy().to_string())`,
        `    .unwrap_or_else(|| ".".to_string());`,
        `Ok(json!(parent))`,
      ],
    };
  }

  // 8. Pure fs.stat / fsProm.stat
  if (/\bfs(?:Prom|Promises)?\.stat(?:Sync)?\s*\(/.test(body) && body.length < 320) {
    return {
      pattern: "fs.stat",
      needsApp: false,
      needsWindow: false,
      uses: ["use std::time::UNIX_EPOCH;"],
      bodyLines: [
        `let p = payload`,
        `    .as_ref()`,
        `    .and_then(|v| {`,
        `        v.as_str()`,
        `            .or_else(|| v.get("file").and_then(|x| x.as_str()))`,
        `            .or_else(|| v.get("path").and_then(|x| x.as_str()))`,
        `    })`,
        `    .ok_or_else(|| "missing file path".to_string())?;`,
        `let meta = std::fs::metadata(p).map_err(|e| e.to_string())?;`,
        `let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0);`,
        `let ctime = meta.created().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0);`,
        `Ok(json!({ "size": meta.len(), "mtimeMs": mtime, "ctimeMs": ctime, "isFile": meta.is_file(), "isDirectory": meta.is_dir() }))`,
      ],
    };
  }

  // 9. Pure fs.access(..., W_OK) writability check
  if (/\bW_OK\b/.test(body) && /\bfs(?:Prom|Promises)?\.access/.test(body) && body.length < 360) {
    return {
      pattern: "fs.isWritable",
      needsApp: false,
      needsWindow: false,
      uses: [],
      bodyLines: [
        `let p = payload`,
        `    .as_ref()`,
        `    .and_then(|v| {`,
        `        v.as_str()`,
        `            .or_else(|| v.get("file").and_then(|x| x.as_str()))`,
        `            .or_else(|| v.get("path").and_then(|x| x.as_str()))`,
        `    })`,
        `    .ok_or_else(|| "missing file path".to_string())?;`,
        `let writable = match std::fs::metadata(p) {`,
        `    Ok(meta) => !meta.permissions().readonly() && std::fs::OpenOptions::new().write(true).open(p).is_ok(),`,
        `    Err(_) => false,`,
        `};`,
        `Ok(json!(writable))`,
      ],
    };
  }

  // 10. Pure fs.existsSync
  if (/\bfs\.existsSync\s*\(/.test(body) && !/\bpath\.join\s*\(\s*\.\.\./.test(body) && body.length < 260) {
    return {
      pattern: "fs.existsSync",
      needsApp: false,
      needsWindow: false,
      uses: ["use std::path::Path;"],
      bodyLines: [
        `let p = payload`,
        `    .as_ref()`,
        `    .and_then(|v| v.as_str().or_else(|| v.get("path").and_then(|x| x.as_str())))`,
        `    .ok_or_else(|| "missing path".to_string())?;`,
        `Ok(json!(Path::new(p).exists()))`,
      ],
    };
  }

  return null;
}

const HELPER_SKIP_LIST = new Set([
  "reqStr",
  "assertReadablePath",
  "assertWritablePath",
  "validateSender",
  "Error",
  "Promise",
  "String",
  "Boolean",
  "Number",
  "if",
  "switch",
]);

export function tryAutoPortSubActions(
  rootDir: string,
  ch: IpcChannel,
  plugins: ReadonlySet<string>,
  sourceCache?: Map<string, string>
): Map<string, AutoPortSubActionMatch> {
  const out = new Map<string, AutoPortSubActionMatch>();
  const loc = ch.mainHandlers[0];
  if (!loc || ch.subActions.length === 0) return out;
  const absPath = resolve(rootDir, loc.file);
  const code = getCleanSource(absPath, sourceCache);
  if (!code) return out;

  const handlerBody = extractHandlerBody(rootDir, ch, sourceCache);
  if (!handlerBody) return out;

  for (const act of ch.subActions) {
    const escaped = act.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const caseRe = new RegExp(
      `\\bcase\\s+(['"\`])${escaped}\\1\\s*:([\\s\\S]*?)(?=\\bcase\\s+['"\`]|\\bdefault\\s*:|\\})`
    );
    const cm = handlerBody.match(caseRe);
    if (!cm) continue;
    let snippet = cm[2].trim();

    // Resolve first non-guard helper call in the case body (e.g. skip reqStr(), resolve dirname())
    for (const m of snippet.matchAll(/\b(?:await\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
      const fnName = m[1];
      if (HELPER_SKIP_LIST.has(fnName)) continue;
      const helperBody = extractNamedFunctionBody(code, fnName);
      if (helperBody) {
        snippet = `${snippet}\n${helperBody}`;
        break;
      }
    }

    // 1. Constant boolean return e.g. `ret = false;`
    if (/^\s*(?:ret\s*=\s*|return\s+)(true|false)\s*;(?:\s*break\s*;)?\s*$/.test(cm[2])) {
      const boolVal = /\btrue\b/.test(cm[2]) ? "true" : "false";
      out.set(act, {
        action: act,
        pattern: `const(${boolVal})`,
        needsApp: false,
        needsWindow: false,
        uses: [],
        armLines: [`Ok(json!(${boolVal}))`],
      });
      continue;
    }

    // 2. windowAction dispatcher (minimize / maximize / unmaximize / close / isMaximized)
    if (/\bminimize\s*\(/.test(snippet) && /\bmaximize\s*\(/.test(snippet) && /\bclose\s*\(/.test(snippet)) {
      out.set(act, {
        action: act,
        pattern: "windowAction",
        needsApp: false,
        needsWindow: true,
        uses: [],
        armLines: [
          `match payload.as_ref().and_then(|v| v.get("method")).and_then(|v| v.as_str()).unwrap_or("") {`,
          `    "minimize" => { let _ = window.minimize(); Ok(Value::Null) }`,
          `    "maximize" => { let _ = window.maximize(); Ok(Value::Null) }`,
          `    "unmaximize" => { let _ = window.unmaximize(); Ok(Value::Null) }`,
          `    "close" => { let _ = window.close(); Ok(Value::Null) }`,
          `    "isMaximized" => Ok(json!(window.is_maximized().unwrap_or(false))),`,
          `    _ => Ok(Value::Null),`,
          `}`,
        ],
      });
      continue;
    }

    // 3. clipboardAction dispatcher (writeText / readText)
    if (
      /\bclipboard\.writeText\s*\(/.test(snippet) &&
      /\bclipboard\.readText\s*\(/.test(snippet) &&
      plugins.has("tauri-plugin-clipboard-manager")
    ) {
      out.set(act, {
        action: act,
        pattern: "clipboardAction",
        needsApp: true,
        needsWindow: false,
        uses: ["use tauri_plugin_clipboard_manager::ClipboardExt;"],
        armLines: [
          `match payload.as_ref().and_then(|v| v.get("method")).and_then(|v| v.as_str()).unwrap_or("") {`,
          `    "writeText" => {`,
          `        let t = payload.as_ref().and_then(|v| v.get("data")).and_then(|v| v.as_str()).unwrap_or("");`,
          `        app.clipboard().write_text(t.to_string()).map_err(|e| e.to_string())?;`,
          `        Ok(Value::Null)`,
          `    }`,
          `    "readText" => Ok(json!(app.clipboard().read_text().unwrap_or_default())),`,
          `    _ => Ok(Value::Null),`,
          `}`,
        ],
      });
      continue;
    }

    // 4. Generic single-op patterns (openExternal, getDocumentsFolder, isFullscreen, exit, dirname, etc.)
    const direct = tryAutoPortHandler(snippet, plugins);
    if (direct) {
      out.set(act, {
        action: act,
        pattern: direct.pattern,
        needsApp: direct.needsApp,
        needsWindow: direct.needsWindow,
        uses: direct.uses,
        armLines: direct.bodyLines.filter((l) => l !== "let _ = payload;"),
      });
    }
  }

  return out;
}
