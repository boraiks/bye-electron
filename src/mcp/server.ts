import { createInterface } from "node:readline";
import { benchProject } from "../commands/bench.js";
import { recordProject } from "../commands/record.js";
import { scaffoldProject } from "../commands/scaffold.js";
import { runScan, writeScanPlan } from "../commands/scan.js";
import { verifyProject } from "../commands/verify.js";
import { VERSION } from "../version.js";

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2024-11-05", "2025-03-26", "2025-06-18"]);
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const TOOL_DEFINITIONS = [
  {
    name: "bye_electron_scan",
    description:
      "Statically analyze an Electron repository without executing code. Extracts IPC channels, multiplexed sub-actions, preload bridges, Electron/Node API mappings to Tauri v2 plugins/capabilities, risks, and a 0-100 readiness score.",
    inputSchema: {
      type: "object",
      properties: {
        targetDir: { type: "string", description: "Path to Electron project directory." },
        writePlan: {
          type: "boolean",
          description: "If true, writes .bye-electron/plan.json.",
        },
      },
      required: ["targetDir"],
    },
  },
  {
    name: "bye_electron_scaffold",
    description:
      "Generate src-tauri/ (Tauri v2 Cargo.toml, capabilities, Rust #[tauri::command] stubs + match-action dispatchers) and frontend compatibility shim (.bye-electron/bridge/electron-shim.js).",
    inputSchema: {
      type: "object",
      properties: {
        targetDir: { type: "string", description: "Path to Electron project directory." },
        force: { type: "boolean", description: "Overwrite existing generated files." },
        dryRun: { type: "boolean", description: "Preview without writing files." },
        frontendDist: { type: "string", description: "Override Tauri frontendDist path." },
        devUrl: { type: "string", description: "Optional Tauri devUrl." },
        noAutoPort: {
          type: "boolean",
          description: "Disable deterministic Rust auto-porting of standard Electron handlers.",
        },
      },
      required: ["targetDir"],
    },
  },
  {
    name: "bye_electron_record",
    description:
      "Prepare or execute the Electron IPC recorder hook (CJS + ESM) to capture golden IPC calls and RAM/size/cold-launch baseline into .bye-electron/recordings.json.",
    inputSchema: {
      type: "object",
      properties: {
        targetDir: { type: "string", description: "Path to Electron project directory." },
        command: {
          type: "string",
          description: "Optional command to execute under the IPC recorder (omit to prepare hooks only).",
        },
        timeoutMs: {
          type: "number",
          description: "Auto-exit recorded Electron app after timeoutMs milliseconds.",
        },
      },
      required: ["targetDir"],
    },
  },
  {
    name: "bye_electron_verify",
    description:
      "Audit Rust Tauri command porting progress (defined, registered, non-stubbed) and replay golden IPC recordings against candidate Tauri results for exact JSON parity.",
    inputSchema: {
      type: "object",
      properties: {
        targetDir: { type: "string", description: "Path to project directory." },
        candidateFile: {
          type: "string",
          description: "Optional path to candidate replay results JSON/JSONL.",
        },
        ignoreKeys: {
          type: "array",
          items: { type: "string" },
          description: "Extra volatile JSON keys to ignore during parity diff.",
        },
        replay: {
          type: "boolean",
          description: "Run built-in Rust IPC replay test (cargo test --test bye_electron_replay) before diffing.",
        },
        cargoCheck: {
          type: "boolean",
          description: "Run cargo check on src-tauri/Cargo.toml.",
        },
      },
      required: ["targetDir"],
    },
  },
  {
    name: "bye_electron_bench",
    description:
      "Compare Electron vs Tauri v2 idle RAM, bundle size, cold launch speed, and IPC parity, optionally exporting a shareable SVG benchmark card.",
    inputSchema: {
      type: "object",
      properties: {
        targetDir: { type: "string", description: "Path to project directory." },
        run: {
          type: "boolean",
          description: "Launch Electron and Tauri binaries to measure live OS process-tree RAM and cold launch.",
        },
        trials: { type: "number", description: "Number of live runs per runtime (default: 3)." },
        cardPath: { type: "string", description: "Optional output path for SVG benchmark card." },
        electronRamMb: { type: "number" },
        electronSizeMb: { type: "number" },
        electronLaunchMs: { type: "number" },
        tauriRamMb: { type: "number" },
        tauriSizeMb: { type: "number" },
        tauriLaunchMs: { type: "number" },
      },
      required: ["targetDir"],
    },
  },
];

function callTool(name: string, args: Record<string, unknown>): unknown {
  const targetDir = typeof args.targetDir === "string" ? args.targetDir : ".";

  switch (name) {
    case "bye_electron_scan": {
      const report = runScan(targetDir);
      const planPath = args.writePlan
        ? writeScanPlan(report.project.targetDir, report)
        : null;
      return { report, planPath };
    }
    case "bye_electron_scaffold":
      return scaffoldProject({
        targetDir,
        force: Boolean(args.force),
        dryRun: Boolean(args.dryRun),
        frontendDist:
          typeof args.frontendDist === "string" ? args.frontendDist : undefined,
        devUrl: typeof args.devUrl === "string" ? args.devUrl : undefined,
        noAutoPort: Boolean(args.noAutoPort),
      });
    case "bye_electron_record":
      return recordProject({
        targetDir,
        command: typeof args.command === "string" ? args.command : undefined,
        prepareOnly: typeof args.command !== "string",
        timeoutMs: typeof args.timeoutMs === "number" ? args.timeoutMs : undefined,
      });
    case "bye_electron_verify":
      return verifyProject({
        targetDir,
        candidateFile:
          typeof args.candidateFile === "string" ? args.candidateFile : undefined,
        ignoreKeys: Array.isArray(args.ignoreKeys)
          ? args.ignoreKeys.filter((k): k is string => typeof k === "string")
          : undefined,
        replay: Boolean(args.replay),
        cargoCheck: Boolean(args.cargoCheck),
      });
    case "bye_electron_bench":
      return benchProject({
        targetDir,
        run: Boolean(args.run),
        trials: typeof args.trials === "number" ? args.trials : undefined,
        settleMs: typeof args.settleMs === "number" ? args.settleMs : undefined,
        ramLabel: typeof args.ramLabel === "string" ? args.ramLabel : undefined,
        electronBin: typeof args.electronBin === "string" ? args.electronBin : undefined,
        tauriBin: typeof args.tauriBin === "string" ? args.tauriBin : undefined,
        cardPath: typeof args.cardPath === "string" ? args.cardPath : undefined,
        electronRamMb:
          typeof args.electronRamMb === "number" ? args.electronRamMb : undefined,
        electronSizeMb:
          typeof args.electronSizeMb === "number" ? args.electronSizeMb : undefined,
        electronLaunchMs:
          typeof args.electronLaunchMs === "number" ? args.electronLaunchMs : undefined,
        tauriRamMb: typeof args.tauriRamMb === "number" ? args.tauriRamMb : undefined,
        tauriSizeMb:
          typeof args.tauriSizeMb === "number" ? args.tauriSizeMb : undefined,
        tauriLaunchMs:
          typeof args.tauriLaunchMs === "number" ? args.tauriLaunchMs : undefined,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export function handleMcpRequest(req: JsonRpcRequest): JsonRpcResponse | null {
  // Notifications have no id and require no response
  if (req.id === undefined) {
    return null;
  }

  const id = req.id;

  if (req.method === "initialize") {
    const requested =
      req.params && typeof req.params.protocolVersion === "string"
        ? req.params.protocolVersion
        : "";
    const negotiated = SUPPORTED_PROTOCOL_VERSIONS.has(requested)
      ? requested
      : DEFAULT_PROTOCOL_VERSION;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiated,
        capabilities: { tools: {} },
        serverInfo: { name: "bye-electron", version: VERSION },
      },
    };
  }

  if (req.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (req.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOL_DEFINITIONS },
    };
  }

  if (req.method === "tools/call") {
    const params = req.params ?? {};
    const toolName = typeof params.name === "string" ? params.name : "";
    const toolArgs =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      const output = callTool(toolName, toolArgs);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : String(err),
            },
          ],
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

export function startMcpServer(): void {
  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      const errResp: JsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      };
      process.stdout.write(JSON.stringify(errResp) + "\n");
      return;
    }

    const resp = handleMcpRequest(req);
    if (resp) {
      process.stdout.write(JSON.stringify(resp) + "\n");
    }
  });
}
