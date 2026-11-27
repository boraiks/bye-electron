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
  // Preserve newlines so line numbers stay accurate.
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => match.replace(/[^\n]/g, " ")
  );
}

function extractBalancedBlock(source: string, openBraceIdx: number): string | null {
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

export interface IpcExtractionResult {
  channels: IpcChannel[];
  bridgeBindings: BridgeBinding[];
  dynamicWarnings: SourceLocation[];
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
    const code = stripLineAndBlockComments(file.content);

    // 1. ipcMain.handle / handleOnce / on / once with string literal channel
    const ipcMainLiteralRe =
      /\bipcMain\.(handleOnce|handle|once|on)\s*\(\s*(['"`])([^'"`$\\]+)\2/g;
    for (const match of code.matchAll(ipcMainLiteralRe)) {
      const method = match[1];
      const channel = match[3];
      const kind: IpcChannel["kind"] =
        method === "handle" || method === "handleOnce" ? "invoke" : "send";
      const entry = getOrCreate(channel, kind);
      entry.mainHandlers.push({
        file: file.relPath,
        line: lineNumberAt(code, match.index ?? 0),
      });
    }

    // Detect dynamic ipcMain calls (non-literal first argument)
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
          line: lineNumberAt(code, match.index ?? 0),
        });
      }
    }

    // 2. ipcRenderer.invoke / send / sendSync / on / once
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
        line: lineNumberAt(code, match.index ?? 0),
      });
    }

    // 3. contextBridge.exposeInMainWorld("namespace", { ... })
    const bridgeRe =
      /\bcontextBridge\.exposeInMainWorld\s*\(\s*(['"`])([^'"`]+)\1\s*,\s*\{/g;
    for (const match of code.matchAll(bridgeRe)) {
      const namespace = match[2];
      const matchStart = match.index ?? 0;
      const openBraceIdx = matchStart + match[0].length - 1;
      const block = extractBalancedBlock(code, openBraceIdx);
      if (!block) continue;

      const inner = block.slice(1, -1);
      // Match property: (...) => ... or property(...) { ... }
      const propRe =
        /(?:^|[,;\n])\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>|:\s*(?:async\s*)?function|\([^)]*\)\s*\{)([^,\n}]+(?:\n\s*[^,\n}]+){0,6})/g;

      for (const pm of inner.matchAll(propRe)) {
        const methodName = pm[1];
        const bodySnippet = pm[2] ?? "";
        const ipcCall = bodySnippet.match(
          /\bipcRenderer\.(invoke|sendSync|send|once|on)\s*\(\s*(['"`])([^'"`$\\]+)\2/
        );
        const propOffset = openBraceIdx + 1 + (pm.index ?? 0);
        const location: SourceLocation = {
          file: file.relPath,
          line: lineNumberAt(code, propOffset),
        };

        if (ipcCall) {
          const rawKind = ipcCall[1];
          const chName = ipcCall[3];
          const bKind: BridgeBinding["kind"] =
            rawKind === "invoke"
              ? "invoke"
              : rawKind === "sendSync"
                ? "sendSync"
                : rawKind === "send"
                  ? "send"
                  : "on";
          bridgeBindings.push({
            namespace,
            method: methodName,
            channel: chName,
            kind: bKind,
            location,
          });
          const ch = channelMap.get(chName);
          if (ch) {
            const fullName = `${namespace}.${methodName}`;
            if (!ch.bridgeMethods.includes(fullName)) {
              ch.bridgeMethods.push(fullName);
            }
          }
        } else {
          bridgeBindings.push({
            namespace,
            method: methodName,
            channel: null,
            kind: "unknown",
            location,
          });
        }
      }
    }
  }

  const channels = [...channelMap.values()]
    .map((ch) => ({
      ...ch,
      matched: ch.mainHandlers.length > 0 && ch.rendererCalls.length > 0,
    }))
    .sort((a, b) => a.channel.localeCompare(b.channel));

  return { channels, bridgeBindings, dynamicWarnings };
}
