import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface ScanReport {
  targetDir: string;
  hasPackageJson: boolean;
  appName: string | null;
  electronVersion: string | null;
  status: "ready-for-v0.1-scanner" | "not-an-electron-project";
}

export function runScan(targetDir: string): ScanReport {
  const absDir = resolve(targetDir);
  const pkgPath = resolve(absDir, "package.json");
  if (!existsSync(pkgPath)) {
    return {
      targetDir: absDir,
      hasPackageJson: false,
      appName: null,
      electronVersion: null,
      status: "not-an-electron-project",
    };
  }

  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    name?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  const electronVersion =
    pkg.dependencies?.electron ?? pkg.devDependencies?.electron ?? null;

  return {
    targetDir: absDir,
    hasPackageJson: true,
    appName: pkg.name ?? null,
    electronVersion,
    status: electronVersion
      ? "ready-for-v0.1-scanner"
      : "not-an-electron-project",
  };
}
