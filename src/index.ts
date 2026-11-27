export const VERSION = "0.1.0";

export { runScan, renderScanReport, writeScanPlan } from "./commands/scan.js";
export { scaffoldProject, renderScaffoldResult } from "./commands/scaffold.js";
export { recordProject, renderRecordResult } from "./commands/record.js";
export { compileRecordingBundle } from "./record/hook.js";

export type {
  ApiMapping,
  BridgeBinding,
  Difficulty,
  IpcChannel,
  MigrationStep,
  ProjectMeta,
  ReadinessScore,
  RiskFinding,
  ScanReport,
  SourceLocation,
} from "./commands/scan.js";
export type {
  GeneratedFile,
  ScaffoldOptions,
  ScaffoldResult,
} from "./commands/scaffold.js";
export type {
  ElectronBaseline,
  RecordedIpcCall,
  RecordingBundle,
  RecordOptions,
  RecordResult,
} from "./commands/record.js";
