import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cliPath = resolve("dist/cli.js");

test("bye-electron --version prints version", () => {
  const out = execFileSync(process.execPath, [cliPath, "--version"], {
    encoding: "utf8",
  }).trim();
  assert.equal(out, "0.1.0");
});

test("bye-electron --help prints commands", () => {
  const out = execFileSync(process.execPath, [cliPath, "--help"], {
    encoding: "utf8",
  });
  assert.match(out, /bye-electron/);
  assert.match(out, /scan/);
  assert.match(out, /verify/);
  assert.match(out, /--write/);
});

test("bye-electron scan reports non-Electron repo cleanly", () => {
  const out = execFileSync(process.execPath, [cliPath, "scan", ".", "--json"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.project.hasPackageJson, true);
  assert.equal(parsed.project.appName, "bye-electron");
  assert.equal(parsed.isElectronProject, false);
  assert.equal(parsed.readiness.grade, "F");
});

test("bye-electron scan --write writes .bye-electron/plan.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-cli-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "tiny-electron",
        main: "main.js",
        devDependencies: { electron: "^32.0.0" },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `const { ipcMain } = require("electron");\nipcMain.handle("ping", () => "pong");\n`
    );

    execFileSync(process.execPath, [cliPath, "scan", dir, "--write"], {
      encoding: "utf8",
    });

    const planPath = join(dir, ".bye-electron", "plan.json");
    assert.equal(existsSync(planPath), true);
    const plan = JSON.parse(readFileSync(planPath, "utf8"));
    assert.equal(plan.project.appName, "tiny-electron");
    assert.equal(plan.ipcChannels.length, 1);
    assert.equal(plan.ipcChannels[0].rustCommand, "ping");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bye-electron scan fails cleanly with exit code 1 on nonexistent path", () => {
  const res = spawnSync(
    process.execPath,
    [cliPath, "scan", "nonexistent-path-xyz-99999"],
    { encoding: "utf8" }
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /target directory not found/i);
});
