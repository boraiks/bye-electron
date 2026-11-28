export { VERSION } from "./version.js";

export { runScan, renderScanReport, writeScanPlan } from "./commands/scan.js";
export { scaffoldProject, renderScaffoldResult } from "./commands/scaffold.js";
export { recordProject, renderRecordResult } from "./commands/record.js";
export { verifyProject, renderVerifyReport } from "./commands/verify.js";
export { benchProject, renderBenchReport } from "./commands/bench.js";
export { setupAgents, renderSetupResult } from "./commands/setup.js";
export { compileRecordingBundle } from "./record/hook.js";
export { deepDiff } from "./verify/parity.js";
export { renderBenchSvg } from "./bench/card.js";
export {
  detectElectronExecutable,
  detectTauriReleaseBinaryPath,
  runLiveBenchmark,
} from "./bench/runner.js";
export { handleMcpRequest, startMcpServer } from "./mcp/server.js";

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
export type {
  CommandAuditItem,
  ParityDiff,
  ReplayCaseResult,
  VerifyOptions,
  VerifyReport,
} from "./commands/verify.js";
export type {
  BenchOptions,
  BenchReport,
  MetricComparison,
} from "./commands/bench.js";
export type {
  LiveBenchmarkSummary,
  LiveTrialSample,
} from "./bench/runner.js";
export type {
  SetupAction,
  SetupOptions,
  SetupResult,
} from "./commands/setup.js";
export type { JsonRpcRequest, JsonRpcResponse } from "./mcp/server.js";
