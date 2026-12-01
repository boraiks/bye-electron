import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BuilderConfig, FileAssociation } from "./types.js";

interface RawBuilderJson {
  appId?: string;
  productName?: string;
  files?: unknown;
  fileAssociations?: unknown;
}

function parseFileAssociations(raw: unknown): FileAssociation[] {
  if (!Array.isArray(raw)) return [];
  const out: FileAssociation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    let exts: string[] = [];
    if (typeof obj.ext === "string" && obj.ext.trim()) {
      exts = [obj.ext.trim().replace(/^\./, "")];
    } else if (Array.isArray(obj.ext)) {
      exts = obj.ext
        .filter((e): e is string => typeof e === "string" && e.trim().length > 0)
        .map((e) => e.trim().replace(/^\./, ""));
    }
    if (exts.length === 0) continue;
    const assoc: FileAssociation = { ext: exts };
    if (typeof obj.name === "string" && obj.name.trim()) assoc.name = obj.name.trim();
    if (typeof obj.description === "string" && obj.description.trim()) {
      assoc.description = obj.description.trim();
    }
    if (typeof obj.mimeType === "string" && obj.mimeType.trim()) {
      assoc.mimeType = obj.mimeType.trim();
    }
    if (typeof obj.role === "string" && obj.role.trim()) assoc.role = obj.role.trim();
    out.push(assoc);
  }
  return out;
}

function parseExcludePatterns(rawFiles: unknown): string[] {
  if (!Array.isArray(rawFiles)) return [];
  const excludes = new Set<string>();
  for (const entry of rawFiles) {
    if (typeof entry === "string" && entry.trim().startsWith("!")) {
      excludes.add(entry.trim().slice(1));
    }
  }
  return [...excludes];
}

function parseJsonConfig(raw: string): RawBuilderJson | null {
  try {
    return JSON.parse(raw) as RawBuilderJson;
  } catch {
    return null;
  }
}

function parseBasicYamlConfig(raw: string): RawBuilderJson {
  const result: RawBuilderJson = {};
  const appIdMatch = raw.match(/^\s*appId\s*:\s*['"]?([^\s'"#]+)['"]?/m);
  if (appIdMatch) result.appId = appIdMatch[1];
  const productMatch = raw.match(/^\s*productName\s*:\s*['"]?([^'"#\r\n]+?)['"]?\s*$/m);
  if (productMatch) result.productName = productMatch[1].trim();

  const excludes: string[] = [];
  for (const m of raw.matchAll(/^\s*-\s*['"]?(!.+?)['"]?\s*$/gm)) {
    excludes.push(m[1].trim());
  }
  if (excludes.length > 0) {
    result.files = excludes;
  }
  return result;
}

function parseForgeConfig(raw: string): RawBuilderJson {
  const result: RawBuilderJson = {};
  const idMatch = raw.match(/\bappBundleId\s*:\s*(['"`])([^'"`]+)\1/);
  if (idMatch) result.appId = idMatch[2];
  const nameMatch = raw.match(/\bpackagerConfig\s*:\s*\{[\s\S]{0,600}?\bname\s*:\s*(['"`])([^'"`]+)\1/);
  if (nameMatch) result.productName = nameMatch[2];
  return result;
}

export function extractBuilderConfig(
  rootDir: string,
  pkgBuild?: unknown
): BuilderConfig | null {
  const merged: BuilderConfig = {
    source: "",
    appId: null,
    productName: null,
    fileAssociations: [],
    excludePatterns: [],
  };
  const sources: string[] = [];

  function absorb(sourceName: string, cfg: RawBuilderJson): void {
    let used = false;
    if (!merged.appId && typeof cfg.appId === "string" && cfg.appId.trim()) {
      merged.appId = cfg.appId.trim();
      used = true;
    }
    if (!merged.productName && typeof cfg.productName === "string" && cfg.productName.trim()) {
      merged.productName = cfg.productName.trim();
      used = true;
    }
    const assocs = parseFileAssociations(cfg.fileAssociations);
    if (assocs.length > 0) {
      const seenKey = new Set(merged.fileAssociations.map((a) => a.ext.join(",")));
      for (const a of assocs) {
        const key = a.ext.join(",");
        if (!seenKey.has(key)) {
          seenKey.add(key);
          merged.fileAssociations.push(a);
          used = true;
        }
      }
    }
    const excludes = parseExcludePatterns(cfg.files);
    if (excludes.length > 0) {
      const seenEx = new Set(merged.excludePatterns);
      for (const ex of excludes) {
        if (!seenEx.has(ex)) {
          seenEx.add(ex);
          merged.excludePatterns.push(ex);
          used = true;
        }
      }
    }
    if (used) sources.push(sourceName);
  }

  // 1. package.json "build" field (electron-builder standard)
  if (pkgBuild && typeof pkgBuild === "object") {
    absorb("package.json#build", pkgBuild as RawBuilderJson);
  }

  // 2. Dedicated electron-builder JSON / YAML files
  const jsonCandidates = [
    "electron-builder.json",
    "electron-builder-win.json",
    "electron-builder-mac.json",
    "electron-builder-linux.json",
    "electron-builder-linux-mac.json",
  ];
  for (const name of jsonCandidates) {
    const abs = resolve(rootDir, name);
    if (!existsSync(abs)) continue;
    try {
      const parsed = parseJsonConfig(readFileSync(abs, "utf8"));
      if (parsed) absorb(name, parsed);
    } catch {
      // ignore unreadable config
    }
  }

  for (const name of ["electron-builder.yml", "electron-builder.yaml"]) {
    const abs = resolve(rootDir, name);
    if (!existsSync(abs)) continue;
    try {
      absorb(name, parseBasicYamlConfig(readFileSync(abs, "utf8")));
    } catch {
      // ignore
    }
  }

  // 3. Electron Forge config
  for (const name of ["forge.config.js", "forge.config.cjs", "forge.config.mjs", "forge.config.ts"]) {
    const abs = resolve(rootDir, name);
    if (!existsSync(abs)) continue;
    try {
      absorb(name, parseForgeConfig(readFileSync(abs, "utf8")));
    } catch {
      // ignore
    }
  }

  if (sources.length === 0) return null;
  merged.source = sources.join(", ");
  return merged;
}
