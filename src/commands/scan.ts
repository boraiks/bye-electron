export { analyzeProject as runScan } from "../scanner/analyze.js";
export { renderScanReport, writeScanPlan } from "../scanner/render.js";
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
} from "../scanner/types.js";
