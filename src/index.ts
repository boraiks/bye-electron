export const VERSION = "0.1.0";

export { runScan, renderScanReport, writeScanPlan } from "./commands/scan.js";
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
