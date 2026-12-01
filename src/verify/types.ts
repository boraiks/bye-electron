export interface ParityDiff {
  path: string;
  expected: unknown;
  actual: unknown;
}

export interface CommandAuditItem {
  channel: string;
  rustCommand: string;
  definedInRust: boolean;
  registeredInHandler: boolean;
  implemented: boolean;
  autoPorted: boolean;
  unimplementedSubActions: string[];
}

export interface ReplayCaseResult {
  seq: number;
  channel: string;
  rustCommand: string;
  status: "pass" | "fail" | "missing";
  diffs: ParityDiff[];
  electronDurationMs: number;
  tauriDurationMs: number | null;
}

export interface VerifyOptions {
  targetDir: string;
  candidateFile?: string;
  runnerCommand?: string;
  ignoreKeys?: string[];
  replay?: boolean;
  cargoCheck?: boolean;
  strict?: boolean;
}

export interface VerifyReport {
  schemaVersion: "0.1";
  generatedAt: string;
  targetDir: string;
  appName: string;
  rustScaffoldPresent: boolean;
  portProgress: {
    totalCommands: number;
    definedCommands: number;
    registeredCommands: number;
    implementedCommands: number;
    autoPortedCommands: number;
    unsafeBlockCount: number;
    percentImplemented: number;
    commands: CommandAuditItem[];
  };
  replay: {
    hasRecordings: boolean;
    hasCandidateResults: boolean;
    totalCases: number;
    passed: number;
    failed: number;
    missing: number;
    parityPercent: number | null;
    cases: ReplayCaseResult[];
  };
  rustReplay: {
    ran: boolean;
    passed: boolean | null;
    output: string | null;
  };
  cargoCheck: {
    ran: boolean;
    passed: boolean | null;
    output: string | null;
  };
  configChecks: {
    tauriConfValid: boolean;
    capabilitiesValid: boolean;
    shimWiredInHtml: boolean | null;
    warnings: string[];
  };
  verdict: "VERIFIED" | "IN_PROGRESS" | "FAILED";
}
