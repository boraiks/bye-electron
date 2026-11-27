import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface SetupOptions {
  targetDir?: string;
  global?: boolean;
  dryRun?: boolean;
}

export interface SetupAction {
  path: string;
  action: "created" | "updated" | "dry-run";
  detail: string;
}

export interface SetupResult {
  scope: "project" | "global";
  baseDir: string;
  actions: SetupAction[];
}

function loadBundledSkill(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../../skills/bye-electron/SKILL.md"),
    resolve(here, "../../../skills/bye-electron/SKILL.md"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return readFileSync(p, "utf8");
    }
  }
  return `---\nname: bye-electron\ndescription: Migrate Electron desktop apps to Tauri v2 piece by piece with recorded IPC parity.\n---\n\nRun bye-electron scan, record, scaffold, verify, and bench.\n`;
}

function writeText(path: string, content: string, dryRun: boolean, detail: string): SetupAction {
  const existed = existsSync(path);
  if (!dryRun) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
  }
  return {
    path,
    action: dryRun ? "dry-run" : existed ? "updated" : "created",
    detail,
  };
}

function mergeMcpJson(mcpPath: string, dryRun: boolean): SetupAction {
  let doc: Record<string, unknown> = {};
  const existed = existsSync(mcpPath);
  if (existed) {
    try {
      doc = JSON.parse(readFileSync(mcpPath, "utf8")) as Record<string, unknown>;
    } catch {
      doc = {};
    }
  }

  const servers =
    doc.mcpServers && typeof doc.mcpServers === "object"
      ? { ...(doc.mcpServers as Record<string, unknown>) }
      : {};

  servers["bye-electron"] = {
    command: "npx",
    args: ["-y", "bye-electron", "mcp"],
  };

  const merged = { ...doc, mcpServers: servers };
  if (!dryRun) {
    mkdirSync(dirname(mcpPath), { recursive: true });
    writeFileSync(mcpPath, JSON.stringify(merged, null, 2) + "\n", "utf8");
  }

  return {
    path: mcpPath,
    action: dryRun ? "dry-run" : existed ? "updated" : "created",
    detail: "Registered bye-electron stdio MCP server",
  };
}

export function setupAgents(options: SetupOptions = {}): SetupResult {
  const scope: SetupResult["scope"] = options.global ? "global" : "project";
  const baseDir = options.global
    ? homedir()
    : resolve(options.targetDir ?? ".");
  const dryRun = Boolean(options.dryRun);
  const skillContent = loadBundledSkill();

  const actions: SetupAction[] = [];

  // Install SKILL.md for Claude Code (.claude/skills) and cross-agent (.agents/skills for Codex/Cursor/Antigravity)
  actions.push(
    writeText(
      resolve(baseDir, ".claude", "skills", "bye-electron", "SKILL.md"),
      skillContent,
      dryRun,
      "Installed Claude Code agent skill"
    )
  );
  actions.push(
    writeText(
      resolve(baseDir, ".agents", "skills", "bye-electron", "SKILL.md"),
      skillContent,
      dryRun,
      "Installed Codex / Cursor / Antigravity agent skill"
    )
  );

  // Merge .mcp.json in project scope (avoid mutating global client-specific configs blindly)
  if (scope === "project") {
    actions.push(mergeMcpJson(resolve(baseDir, ".mcp.json"), dryRun));
  }

  return { scope, baseDir, actions };
}

export function renderSetupResult(result: SetupResult): string {
  const lines: string[] = [];
  lines.push(`bye-electron setup (${result.scope})`);
  lines.push("=".repeat(64));
  lines.push(`Base Dir : ${result.baseDir}`);
  for (const a of result.actions) {
    lines.push(`  [${a.action.toUpperCase().padEnd(7)}] ${a.path}`);
    lines.push(`            ${a.detail}`);
  }
  if (result.scope === "global") {
    lines.push("");
    lines.push("Add this MCP server to your agent client config:");
    lines.push('  "bye-electron": { "command": "npx", "args": ["-y", "bye-electron", "mcp"] }');
  }
  lines.push("=".repeat(64));
  return lines.join("\n") + "\n";
}
