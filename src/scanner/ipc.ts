import { lineNumberAt, type ScannedFile } from "./files.js";
import type { BridgeBinding, IpcChannel, SourceLocation } from "./types.js";

export function toRustCommandName(channel: string): string {
  const cleaned = channel
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  if (!cleaned) return "ipc_command";
  return /^[0-9]/.test(cleaned) ? `cmd_${cleaned}` : cleaned;
}

function stripLineAndBlockComments(source: string): string {
  return source.replace(
    /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => {
      if (match.startsWith("//") || match.startsWith("/*")) {
        return match.replace(/[^\n]/g, " ");
      }
      return match;
    }
  );
}

export function extractBalancedBlock(source: string, openBraceIdx: number): string | null {
  if (source[openBraceIdx] !== "{") return null;
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;

  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIdx, i + 1);
      }
    }
  }
  return null;
}

function extractMultiplexedSubActions(code: string, matchEnd: number): string[] {
  // Only inspect a block body that directly belongs to this ipcMain callback
  const lookahead = code.slice(matchEnd, matchEnd + 180);
  const fnMatch = lookahead.match(
    /^\s*,\s*(?:async\s+)?(?:function\s*[A-Za-z0-9_$]*\s*\([^)]*\)|\([^)]*\)\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)\s*\{/
  );
  if (!fnMatch) return [];
  const block = extractBalancedBlock(code, matchEnd + fnMatch[0].length - 1);
  if (!block) return [];

  const switchMatch = block.match(
    /\bswitch\s*\(\s*[A-Za-z_$][A-Za-z0-9_$.]*\.(action|type|cmd|command|method|op)\s*\)\s*\{/
  );
  if (!switchMatch || switchMatch.index === undefined) return [];

  const switchBraceIdx = switchMatch.index + switchMatch[0].length - 1;
  const switchBlock = extractBalancedBlock(block, switchBraceIdx);
  if (!switchBlock) return [];

  const actions = new Set<string>();
  const caseRe = /\bcase\s+(['"`])([^'"`]+)\1\s*:/g;
  for (const m of switchBlock.matchAll(caseRe)) {
    actions.add(m[2]);
  }
  return [...actions];
}

interface ParsedObjectProp {
  name: string;
  body: string;
  offset: number;
}

function splitTopLevelObjectProps(blockWithBraces: string): ParsedObjectProp[] {
  const inner = blockWithBraces.slice(1, -1);
  const props: ParsedObjectProp[] = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  let escaped = false;
  let start = 0;

  function flush(end: number): void {
    const raw = inner.slice(start, end);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const leadingWs = raw.indexOf(trimmed);
    const propMatch = trimmed.match(
      /^([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::([\s\S]*)|(\([\s\S]*))$/
    );
    if (!propMatch) return;
    props.push({
      name: propMatch[1],
      body: (propMatch[2] ?? propMatch[3] ?? "").trim(),
      offset: 1 + start + leadingWs,
    });
  }

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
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
    if (ch === "{") braceDepth++;
    else if (ch === "}") braceDepth--;
    else if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth--;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth--;
    else if (ch === "," && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      flush(i);
      start = i + 1;
    }
  }
  flush(inner.length);
  return props;
}

function collectStringConstantsFromCode(code: string): Map<string, string> {
  const table = new Map<string, string>();

  // 1. const FOO = "bar" / export const FOO: string = 'bar'
  const scalarRe =
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=]+)?\s*=\s*(['"`])([^'"`$\\\r\n]+)\2(?:\s+as\s+const)?/g;
  for (const m of code.matchAll(scalarRe)) {
    table.set(m[1], m[3]);
  }

  // 2. const CHANNELS = { SAVE: "notes:save", ... } (as const)
  const objRe =
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=]+)?\s*=\s*\{/g;
  for (const m of code.matchAll(objRe)) {
    const objName = m[1];
    const openIdx = (m.index ?? 0) + m[0].length - 1;
    const block = extractBalancedBlock(code, openIdx);
    if (!block || block.length > 8000) continue;
    const propRe =
      /(?:^|[{,\n])\s*(['"]?)([A-Za-z_$][A-Za-z0-9_$]*)\1\s*:\s*(['"`])([^'"`$\\\r\n]+)\3/g;
    for (const pm of block.matchAll(propRe)) {
      table.set(`${objName}.${pm[2]}`, pm[4]);
    }
  }

  // 3. TypeScript enum Ipc { SAVE = "notes:save", ... }
  const enumRe = /\b(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\{/g;
  for (const m of code.matchAll(enumRe)) {
    const enumName = m[1];
    const openIdx = (m.index ?? 0) + m[0].length - 1;
    const block = extractBalancedBlock(code, openIdx);
    if (!block || block.length > 8000) continue;
    const memberRe =
      /(?:^|[{,\n])\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(['"`])([^'"`$\\\r\n]+)\2/g;
    for (const mm of block.matchAll(memberRe)) {
      table.set(`${enumName}.${mm[1]}`, mm[3]);
    }
  }

  return table;
}

function resolveChannelExpr(
  expr: string,
  localConsts: Map<string, string>,
  globalConsts: Map<string, string>
): string | null {
  const trimmed = expr.trim();
  const lit = trimmed.match(/^(['"`])([^'"`$\\]+)\1$/);
  if (lit) return lit[2];
  if (/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)?$/.test(trimmed)) {
    return localConsts.get(trimmed) ?? globalConsts.get(trimmed) ?? null;
  }
  return null;
}

export interface IpcExtractionResult {
  channels: IpcChannel[];
  bridgeBindings: BridgeBinding[];
  dynamicWarnings: SourceLocation[];
  hasDynamicBridgeDispatcher: boolean;
}

export function extractIpcAndBridge(files: ScannedFile[]): IpcExtractionResult {
  const channelMap = new Map<string, IpcChannel>();
  const bridgeBindings: BridgeBinding[] = [];
  const dynamicWarnings: SourceLocation[] = [];

  // Pre-pass: collect string constants, const object maps, and TS enums across the project
  const globalConsts = new Map<string, string>();
  const fileConsts = new Map<string, Map<string, string>>();
  for (const file of files) {
    if (
      !file.content.includes("const ") &&
      !file.content.includes("enum ") &&
      !file.content.includes("let ") &&
      !file.content.includes("var ")
    ) {
      continue;
    }
    const clean = stripLineAndBlockComments(file.content);
    const local = collectStringConstantsFromCode(clean);
    if (local.size > 0) {
      fileConsts.set(file.relPath, local);
      for (const [k, v] of local.entries()) {
        if (!globalConsts.has(k)) {
          globalConsts.set(k, v);
        }
      }
    }
  }

  function getOrCreate(
    channel: string,
    kind: IpcChannel["kind"]
  ): IpcChannel {
    let existing = channelMap.get(channel);
    if (!existing) {
      existing = {
        channel,
        rustCommand: toRustCommandName(channel),
        kind,
        mainHandlers: [],
        rendererCalls: [],
        bridgeMethods: [],
        subActions: [],
        matched: false,
      };
      channelMap.set(channel, existing);
    } else if (
      kind === "sendSync" ||
      (existing.kind === "event" && kind !== "event")
    ) {
      existing.kind = kind;
    }
    return existing;
  }

  for (const file of files) {
    // Fast-path skip for files with zero IPC/bridge symbols
    const hasMain = file.content.includes("ipcMain");
    const hasRenderer = file.content.includes("ipcRenderer");
    const hasBridge = file.content.includes("contextBridge");
    if (!hasMain && !hasRenderer && !hasBridge) {
      continue;
    }

    const code = stripLineAndBlockComments(file.content);
    const localConsts = fileConsts.get(file.relPath) ?? new Map<string, string>();

    // 1. ipcMain handlers (string literals OR resolved constants/enums) + multiplexed switch sub-actions
    if (hasMain) {
      const ipcMainRe =
        /\bipcMain\.(handleOnce|handle|once|on)\s*\(\s*('[^'\\\r\n]+'|"[^"\\\r\n]+"|`[^`$\\\r\n]+`|[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)?|[^,)\s]+)/g;
      for (const match of code.matchAll(ipcMainRe)) {
        const method = match[1];
        const rawArg = match[2];
        const startIdx = match.index ?? 0;
        const resolved = resolveChannelExpr(rawArg, localConsts, globalConsts);

        if (resolved) {
          const kind: IpcChannel["kind"] =
            method === "handle" || method === "handleOnce" ? "invoke" : "send";
          const entry = getOrCreate(resolved, kind);
          entry.mainHandlers.push({
            file: file.relPath,
            line: lineNumberAt(file, startIdx),
          });

          const subActions = extractMultiplexedSubActions(code, startIdx + match[0].length);
          for (const act of subActions) {
            if (!entry.subActions.includes(act)) {
              entry.subActions.push(act);
            }
          }
        } else {
          dynamicWarnings.push({
            file: file.relPath,
            line: lineNumberAt(file, startIdx),
          });
        }
      }
    }

    // 2. ipcRenderer calls (string literals OR resolved constants/enums)
    if (hasRenderer) {
      const ipcRendererRe =
        /\bipcRenderer\.(invoke|sendSync|send|once|on)\s*\(\s*('[^'\\\r\n]+'|"[^"\\\r\n]+"|`[^`$\\\r\n]+`|[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)?)/g;
      for (const match of code.matchAll(ipcRendererRe)) {
        const method = match[1];
        const rawArg = match[2];
        const resolved = resolveChannelExpr(rawArg, localConsts, globalConsts);
        if (!resolved) continue;

        const kind: IpcChannel["kind"] =
          method === "invoke"
            ? "invoke"
            : method === "sendSync"
              ? "sendSync"
              : method === "send"
                ? "send"
                : "event";
        const entry = getOrCreate(resolved, kind);
        entry.rendererCalls.push({
          file: file.relPath,
          line: lineNumberAt(file, match.index ?? 0),
        });
      }
    }

    // 3. contextBridge.exposeInMainWorld("namespace", { ... })
    if (hasBridge) {
      const bridgeRe =
        /\bcontextBridge\.exposeInMainWorld\s*\(\s*(['"`])([^'"`]+)\1\s*,\s*\{/g;
      for (const match of code.matchAll(bridgeRe)) {
        const namespace = match[2];
        const matchStart = match.index ?? 0;
        const openBraceIdx = matchStart + match[0].length - 1;
        const block = extractBalancedBlock(code, openBraceIdx);
        if (!block) continue;

        const props = splitTopLevelObjectProps(block);
        for (const prop of props) {
          const location: SourceLocation = {
            file: file.relPath,
            line: lineNumberAt(file, openBraceIdx + prop.offset),
          };

          const callMatch = prop.body.match(
            /\bipcRenderer\.(invoke|sendSync|send|once|on)\s*\(\s*('[^'\\\r\n]+'|"[^"\\\r\n]+"|`[^`$\\\r\n]+`|[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)?|[^,)\s]+)/
          );
          if (callMatch) {
            const rawKind = callMatch[1];
            const rawArg = callMatch[2];
            const chName = resolveChannelExpr(rawArg, localConsts, globalConsts);
            const bKind: BridgeBinding["kind"] =
              rawKind === "invoke"
                ? "invoke"
                : rawKind === "sendSync"
                  ? "sendSync"
                  : rawKind === "send"
                    ? "send"
                    : rawKind === "once"
                      ? "once"
                      : "on";

            if (chName) {
              bridgeBindings.push({
                namespace,
                method: prop.name,
                channel: chName,
                kind: bKind,
                dynamicChannel: false,
                location,
              });
              const ch = channelMap.get(chName);
              if (ch) {
                const fullName = `${namespace}.${prop.name}`;
                if (!ch.bridgeMethods.includes(fullName)) {
                  ch.bridgeMethods.push(fullName);
                }
              }
            } else {
              bridgeBindings.push({
                namespace,
                method: prop.name,
                channel: null,
                kind: bKind,
                dynamicChannel: true,
                location,
              });
            }
            continue;
          }

          const isFn = /=>|\bfunction\b|^\(/.test(prop.body);
          bridgeBindings.push({
            namespace,
            method: prop.name,
            channel: null,
            kind: isFn ? "unknown" : "value",
            dynamicChannel: false,
            location,
          });
        }
      }
    }
  }

  const hasDynamicBridgeDispatcher = bridgeBindings.some((b) => b.dynamicChannel);

  const channels = [...channelMap.values()]
    .map((ch) => ({
      ...ch,
      matched:
        (ch.mainHandlers.length > 0 && ch.rendererCalls.length > 0) ||
        (ch.mainHandlers.length > 0 && hasDynamicBridgeDispatcher),
    }))
    .sort((a, b) => a.channel.localeCompare(b.channel));

  return { channels, bridgeBindings, dynamicWarnings, hasDynamicBridgeDispatcher };
}
