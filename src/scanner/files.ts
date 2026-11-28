import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  "build",
  "release",
  "coverage",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".vite",
  ".turbo",
  ".parcel-cache",
  ".cache",
  ".webpack",
  ".bye-electron",
  "src-tauri",
  "target",
  "__pycache__",
  "fixtures",
  "__fixtures__",
  "test",
  "tests",
  "__tests__",
]);

const SOURCE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".vue",
  ".svelte",
]);

const MAX_FILE_BYTES = 1024 * 1024; // 1 MB guard against minified bundles

export interface ScannedFile {
  absPath: string;
  relPath: string;
  content: string;
  _lineStarts?: number[];
}

export function normalizeRelPath(rootDir: string, absPath: string): string {
  return relative(rootDir, absPath).split("\\").join("/");
}

export function collectSourceFiles(rootDir: string): ScannedFile[] {
  const results: ScannedFile[] = [];

  function walk(currentDir: string): void {
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(join(currentDir, entry.name));
        continue;
      }

      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(ext)) continue;
      if (
        entry.name.endsWith(".min.js") ||
        entry.name.endsWith(".d.ts") ||
        /\.(test|spec)\.[cm]?[jt]sx?$/i.test(entry.name)
      ) {
        continue;
      }

      const absPath = join(currentDir, entry.name);
      try {
        const st = statSync(absPath);
        if (st.size > MAX_FILE_BYTES) continue;
        const content = readFileSync(absPath, "utf8");
        results.push({
          absPath,
          relPath: normalizeRelPath(rootDir, absPath),
          content,
        });
      } catch {
        continue;
      }
    }
  }

  walk(rootDir);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return results;
}

function buildLineStarts(content: string): number[] {
  const starts = [0];
  let idx = content.indexOf("\n");
  while (idx !== -1) {
    starts.push(idx + 1);
    idx = content.indexOf("\n", idx + 1);
  }
  return starts;
}

export function lineNumberAt(fileOrContent: ScannedFile | string, index: number): number {
  let starts: number[];
  if (typeof fileOrContent === "string") {
    starts = buildLineStarts(fileOrContent);
  } else {
    if (!fileOrContent._lineStarts) {
      fileOrContent._lineStarts = buildLineStarts(fileOrContent.content);
    }
    starts = fileOrContent._lineStarts;
  }

  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= index) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(1, lo);
}
