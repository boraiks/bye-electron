export interface ScaffoldOptions {
  targetDir: string;
  force?: boolean;
  dryRun?: boolean;
  frontendDist?: string;
  devUrl?: string;
  toolchain?: string;
  browserArgs?: string;
  noAutoPort?: boolean;
}

export interface GeneratedFile {
  relPath: string;
  action: "created" | "skipped" | "overwritten";
  reason?: string;
}

export interface ScaffoldResult {
  targetDir: string;
  appName: string;
  crateName: string;
  identifier: string;
  plugins: string[];
  capabilities: string[];
  ipcCommands: string[];
  autoPortedCommands: string[];
  autoPortedSubActions: number;
  bridgeNamespaces: string[];
  files: GeneratedFile[];
}
