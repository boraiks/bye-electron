import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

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
});

test("bye-electron scan --json returns structured output", () => {
  const out = execFileSync(process.execPath, [cliPath, "scan", ".", "--json"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.hasPackageJson, true);
  assert.equal(parsed.appName, "bye-electron");
});
