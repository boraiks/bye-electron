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

    // 1. ipcMain handlers + multiplexed switch(*.action) sub-actions
    if (hasMain) {
      const ipcMainLiteralRe =
        /\bipcMain\.(handleOnce|handle|once|on)\s*\(\s*(['"`])([^'"`$\\]+)\2/g;
      for (const match of code.matchAll(ipcMainLiteralRe)) {
        const method = match[1];
        const channel = match[3];
        const kind: IpcChannel["kind"] =
          method === "handle" || method === "handleOnce" ? "invoke" : "send";
        const entry = getOrCreate(channel, kind);
        const startIdx = match.index ?? 0;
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
      }

      const ipcMainAnyRe = /\bipcMain\.(handleOnce|handle|once|on)\s*\(\s*([^,)\s]+)/g;
      for (const match of code.matchAll(ipcMainAnyRe)) {
        const arg = match[2];
        if (
          !arg.startsWith("'") &&
          !arg.startsWith('"') &&
          !(arg.startsWith("`") && !arg.includes("${"))
        ) {
          dynamicWarnings.push({
            file: file.relPath,
            line: lineNumberAt(file, match.index ?? 0),
          });
        }
      }
    }

    // 2. ipcRenderer calls
    if (hasRenderer) {
      const ipcRendererLiteralRe =
        /\bipcRenderer\.(invoke|sendSync|send|once|on)\s*\(\s*(['"`])([^'"`$\\]+)\2/g;
      for (const match of code.matchAll(ipcRendererLiteralRe)) {
        const method = match[1];
        const channel = match[3];
        const kind: IpcChannel["kind"] =
          method === "invoke"
            ? "invoke"
            : method === "sendSync"
              ? "sendSync"
              : method === "send"
                ? "send"
                : "event";
        const entry = getOrCreate(channel, kind);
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

          const literalCall = prop.body.match(
            /\bipcRenderer\.(invoke|sendSync|send|once|on)\s*\(\s*(['"`])([^'"`$\\]+)\2/
          );
          if (literalCall) {
            const rawKind = literalCall[1];
            const chName = literalCall[3];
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
            continue;
          }

          const dynamicCall = prop.body.match(
            /\bipcRenderer\.(invoke|sendSync|send|once|on)\s*\(\s*([^,)\s]+)/
          );
          if (dynamicCall) {
            const rawKind = dynamicCall[1];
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
            bridgeBindings.push({
              namespace,
              method: prop.name,
              channel: null,
              kind: bKind,
              dynamicChannel: true,
              location,
            });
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
