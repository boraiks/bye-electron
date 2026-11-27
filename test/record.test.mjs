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
