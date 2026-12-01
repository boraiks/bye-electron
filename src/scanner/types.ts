export type Difficulty = "easy" | "medium" | "hard";

export interface SourceLocation {
  file: string;
  line: number;
}

export interface IpcChannel {
  channel: string;
  rustCommand: string;
  kind: "invoke" | "send" | "sendSync" | "event";
  mainHandlers: SourceLocation[];
  rendererCalls: SourceLocation[];
  bridgeMethods: string[];
  subActions: string[];
  matched: boolean;
}

export interface BridgeBinding {
  namespace: string;
  method: string;
  channel: string | null;
  kind: "invoke" | "send" | "sendSync" | "on" | "once" | "value" | "unknown";
  dynamicChannel: boolean;
  location: SourceLocation;
}

export interface ApiMapping {
  api: string;
  category: "electron" | "node" | "package";
  tauriTarget: string;
  tauriPlugin: string | null;
  capabilities: string[];
  difficulty: Difficulty;
  note: string;
  locations: SourceLocation[];
}

export interface RiskFinding {
  id: string;
  severity: "high" | "medium" | "low";
  penalty: number;
  message: string;
  locations: SourceLocation[];
}

export interface MigrationStep {
  order: number;
  phase: "scaffold" | "plugins" | "bridge" | "ipc" | "verify";
  title: string;
  detail: string;
  target: string;
  difficulty: Difficulty;
}

export interface ProjectMeta {
  targetDir: string;
  hasPackageJson: boolean;
  appName: string | null;
  appVersion: string | null;
  electronVersion: string | null;
  packageManager: "pnpm" | "yarn" | "bun" | "npm";
  frontendFramework: string;
  bundler: string;
  mainEntry: string | null;
  preloadFiles: string[];
  scannedFiles: number;
}

export interface ReadinessScore {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  verdict: string;
  deductions: Array<{ reason: string; points: number }>;
}

export interface FileAssociation {
  ext: string[];
  name?: string;
  description?: string;
  mimeType?: string;
  role?: string;
}

export interface BuilderConfig {
  source: string;
  appId: string | null;
  productName: string | null;
  fileAssociations: FileAssociation[];
  excludePatterns: string[];
}

export interface ScanReport {
  schemaVersion: "0.1";
  generatedAt: string;
  project: ProjectMeta;
  isElectronProject: boolean;
  readiness: ReadinessScore;
  ipcChannels: IpcChannel[];
  dynamicIpcWarnings: SourceLocation[];
  bridgeBindings: BridgeBinding[];
  apiMappings: ApiMapping[];
  customSchemes: string[];
  builderConfig: BuilderConfig | null;
  recommendedPlugins: string[];
  recommendedCapabilities: string[];
  risks: RiskFinding[];
  steps: MigrationStep[];
}
