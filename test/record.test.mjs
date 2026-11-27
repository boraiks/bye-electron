import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordProject } from "../dist/index.js";

test("record captures real IPC invoke/send/sendSync calls and app metrics via NODE_OPTIONS hook", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-record-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "mock-electron-app",
        main: "run.cjs",
        devDependencies: { electron: "^33.0.0" },
      })
    );

    // Create a mock 'electron' module inside node_modules/electron to exercise the real CJS hook
    const mockElectronDir = join(dir, "node_modules", "electron");
    mkdirSync(mockElectronDir, { recursive: true });
    writeFileSync(
      join(mockElectronDir, "index.js"),
      `
const handlers = new Map();
const listeners = new Map();
module.exports = {
  ipcMain: {
    handle(ch, fn) { handlers.set(ch, fn); },
    on(ch, fn) { listeners.set(ch, fn); },
    _invoke(ch, ...args) { return handlers.get(ch)({}, ...args); },
    _emit(ch, event, ...args) { return listeners.get(ch)(event, ...args); },
  },
  app: {
    whenReady: () => Promise.resolve(),
    getAppMetrics: () => [
      { type: "Browser", memory: { workingSetSize: 102400 } },
      { type: "GPU", memory: { workingSetSize: 81920 } },
      { type: "Tab", memory: { workingSetSize: 143360 } },
    ],
  },
};
`
    );

    writeFileSync(
      join(dir, "run.cjs"),
      `
const { ipcMain } = require("electron");
ipcMain.handle("notes:save", async (_e, payload) => ({ ok: true, saved: payload.name }));
ipcMain.on("config:get", (e, key) => { e.returnValue = key === "theme" ? "dark" : null; });
ipcMain.on("clipboard:copy", (_e, text) => text);

(async () => {
  const r = await ipcMain._invoke("notes:save", { name: "hello.md", content: "world" });
  if (!r.ok) process.exit(2);
  const syncEvt = {};
  ipcMain._emit("config:get", syncEvt, "theme");
  if (syncEvt.returnValue !== "dark") process.exit(3);
  ipcMain._emit("clipboard:copy", {}, "copied text");
  await new Promise((res) => setTimeout(res, 25));
})();
`
    );

    const result = recordProject({
      targetDir: dir,
      command: `"${process.execPath}" run.cjs`,
    });

    assert.equal(result.mode, "executed");
    assert.equal(result.exitCode, 0);

    const saved = JSON.parse(readFileSync(result.bundlePath, "utf8"));
    assert.equal(saved.appName, "mock-electron-app");
    assert.equal(saved.calls.length, 3);

    const saveCall = saved.calls.find((c) => c.channel === "notes:save");
    assert.equal(saveCall.kind, "invoke");
    assert.equal(saveCall.rustCommand, "notes_save");
    assert.deepEqual(saveCall.result, { ok: true, saved: "hello.md" });

    const syncCall = saved.calls.find((c) => c.channel === "config:get");
    assert.equal(syncCall.kind, "sendSync");
    assert.equal(syncCall.result, "dark");

    const copyCall = saved.calls.find((c) => c.channel === "clipboard:copy");
    assert.equal(copyCall.kind, "send");

    assert.equal(saved.baseline.idleRamMb, 320);
    assert.equal(saved.baseline.processCount, 3);
    assert.equal(typeof saved.baseline.coldLaunchMs, "number");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("record captures IPC from ESM ('type': 'module') Electron projects", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-record-esm-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "esm-electron-app",
        type: "module",
        main: "run.js",
        devDependencies: { electron: "^33.0.0" },
      })
    );
    const mockElectronDir = join(dir, "node_modules", "electron");
    mkdirSync(mockElectronDir, { recursive: true });
    writeFileSync(
      join(mockElectronDir, "package.json"),
      JSON.stringify({ name: "electron", main: "index.cjs" })
    );
    writeFileSync(
      join(mockElectronDir, "index.cjs"),
      `
const handlers = new Map();
exports.ipcMain = {
  handle(ch, fn) { handlers.set(ch, fn); },
  on() {},
  _invoke(ch, ...args) { return handlers.get(ch)({}, ...args); },
};
exports.app = { whenReady: () => Promise.resolve(), getAppMetrics: () => [] };
`
    );
    writeFileSync(
      join(dir, "run.js"),
      `
import { ipcMain } from "electron";
ipcMain.handle("doc:open", async (_e, path) => ({ path, ok: true }));
const res = await ipcMain._invoke("doc:open", "diagram.drawio");
if (!res.ok) process.exit(2);
`
    );

    const result = recordProject({
      targetDir: dir,
      command: `"${process.execPath}" run.js`,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.bundle.calls.length, 1);
    assert.equal(result.bundle.calls[0].channel, "doc:open");
    assert.deepEqual(result.bundle.calls[0].result, { path: "diagram.drawio", ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("record merges multi-phase baselines preferring window-ready launch and settled process RAM", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-record-baseline-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "phase-app", devDependencies: { electron: "^33.0.0" } })
    );
    mkdirSync(join(dir, ".bye-electron"), { recursive: true });
    writeFileSync(
      join(dir, ".bye-electron", "recordings.jsonl"),
      [
        JSON.stringify({ type: "baseline", phase: "when-ready", coldLaunchMs: 410, idleRamMb: 92.4, processCount: 1 }),
        JSON.stringify({ type: "baseline", phase: "window-ready", coldLaunchMs: 890, idleRamMb: 310.2, processCount: 4 }),
        JSON.stringify({ type: "baseline", phase: "settled", coldLaunchMs: null, idleRamMb: 540.8, processCount: 4 }),
      ].join("\n") + "\n"
    );

    const result = recordProject({ targetDir: dir, prepareOnly: true });
    assert.equal(result.bundle.baseline.coldLaunchMs, 890);
    assert.equal(result.bundle.baseline.idleRamMb, 540.8);
    assert.equal(result.bundle.baseline.processCount, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
