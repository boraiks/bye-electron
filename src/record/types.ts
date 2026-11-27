export interface RecordedIpcCall {
  seq: number;
  ts: string;
  kind: "invoke" | "send" | "sendSync";
  channel: string;
  rustCommand: string;
  args: unknown[];
  result?: unknown;
  error?: string;
  durationMs: number;
}

export interface ElectronBaseline {
  platform: string;
  arch: string;
  capturedAt: string;
  coldLaunchMs: number | null;
  idleRamMb: number | null;
  processCount: number | null;
  electronRuntimeDiskMb: number | null;
  notes: string[];
}

export interface RecordingBundle {
  schemaVersion: "0.1";
  appName: string;
  targetDir: string;
  generatedAt: string;
  baseline: ElectronBaseline;
  calls: RecordedIpcCall[];
  channelSummary: Record<string, number>;
}

export interface RecordOptions {
  targetDir: string;
  prepareOnly?: boolean;
  command?: string;
  timeoutMs?: number;
}

export interface RecordResult {
  targetDir: string;
  hookPath: string;
  esmHookPath: string;
  jsonlPath: string;
  bundlePath: string;
  mode: "prepared" | "executed";
  exitCode: number | null;
  bundle: RecordingBundle;
}
