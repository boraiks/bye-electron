import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runScan, scaffoldProject } from "../dist/index.js";

test("scanner extracts all IPC channels, bridge methods, APIs and Grade A on sample-notes", () => {
  const fixtureDir = resolve("fixtures/sample-notes");
  const report = runScan(fixtureDir);

  assert.equal(report.isElectronProject, true);
  assert.equal(report.project.appName, "sample-notes");
  assert.equal(report.project.electronVersion, "^33.0.0");
  assert.deepEqual(report.project.preloadFiles, ["src/preload.cjs"]);

  assert.equal(report.ipcChannels.length, 8);
  assert.ok(report.ipcChannels.every((c) => c.matched));

  const byChannel = new Map(report.ipcChannels.map((c) => [c.channel, c]));
  assert.equal(byChannel.get("notes:save")?.rustCommand, "notes_save");
  assert.deepEqual(byChannel.get("notes:save")?.bridgeMethods, ["notesAPI.saveNote"]);
  assert.equal(byChannel.get("shell:openExternal")?.rustCommand, "shell_open_external");
  assert.equal(byChannel.get("clipboard:copy")?.kind, "send");

  assert.ok(report.recommendedPlugins.includes("tauri-plugin-dialog"));
  assert.ok(report.recommendedPlugins.includes("tauri-plugin-clipboard-manager"));
  assert.ok(report.recommendedPlugins.includes("tauri-plugin-opener"));
  assert.ok(report.recommendedPlugins.includes("tauri-plugin-fs"));
  assert.ok(report.recommendedPlugins.includes("tauri-plugin-os"));
  assert.ok(report.recommendedPlugins.includes("tauri-plugin-store"));

  assert.equal(report.risks.length, 0);
  assert.equal(report.readiness.score, 100);
  assert.equal(report.readiness.grade, "A");
  assert.ok(report.steps.length >= 11);
});

test("scanner catches high-risk legacy Electron patterns and native addons", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-legacy-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "legacy-monster",
        version: "2.1.0",
        main: "main.js",
        dependencies: {
          react: "^18.0.0",
          "@electron/remote": "^2.1.0",
          "better-sqlite3": "^11.0.0",
          "node-pty": "^1.0.0",
        },
        devDependencies: {
          electron: "^28.0.0",
          webpack: "^5.0.0",
        },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
const { BrowserWindow, ipcMain, session } = require("electron");
const dynamicCh = "dyn:ch";
new BrowserWindow({
  webPreferences: {
    nodeIntegration: true,
    contextIsolation: false
  }
});
// commented out ipcMain.handle("fake:comment", () => {})
ipcMain.handle(dynamicCh, () => 1);
ipcMain.on("sync:get", (e) => { e.returnValue = 42; });
session.defaultSession.webRequest.onBeforeSendHeaders(() => {});
`
    );
    writeFileSync(
      join(dir, "renderer.js"),
      `
const { ipcRenderer } = require("electron");
const x = ipcRenderer.sendSync("sync:get");
`
    );

    const report = runScan(dir);
    assert.equal(report.isElectronProject, true);
    assert.equal(report.project.frontendFramework, "React");
    assert.equal(report.project.bundler, "Webpack");

    // Commented out handler must NOT be extracted
    assert.equal(
      report.ipcChannels.some((c) => c.channel === "fake:comment"),
      false
    );

    const riskIds = new Set(report.risks.map((r) => r.id));
    assert.ok(riskIds.has("node-integration-true"));
    assert.ok(riskIds.has("context-isolation-false"));
    assert.ok(riskIds.has("electron-remote"));
    assert.ok(riskIds.has("ipc-send-sync"));
    assert.ok(riskIds.has("dynamic-ipc"));

    assert.ok(report.recommendedPlugins.includes("tauri-plugin-sql"));
    assert.ok(report.readiness.score < 35);
    assert.equal(report.readiness.grade, "F");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scanner distinguishes CSP-only session usage and extracts multiplexed switch sub-actions", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-mux-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "mux-app",
        type: "module",
        main: "main.js",
        devDependencies: { electron: "^33.0.0" },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
import { ipcMain, session, Menu as menu } from "electron";
session.defaultSession.webRequest.onHeadersReceived((d, cb) => {
  cb({ responseHeaders: { "Content-Security-Policy": ["default-src 'self'"] } });
});
menu.buildFromTemplate([]);
ipcMain.on("rendererReq", (event, args) => {
  switch (args.action) {
    case "openFile": return 1;
    case "saveFile": return 2;
    case "watchFile": return 3;
  }
});
`
    );
    writeFileSync(
      join(dir, "preload.js"),
      `
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("electron", {
  request: (msg) => ipcRenderer.send("rendererReq", msg),
});
`
    );

    const report = runScan(dir);
    assert.equal(report.readiness.score, 100);
    assert.ok(report.apiMappings.some((m) => m.api === "electron.Menu"));
    assert.ok(
      report.apiMappings.some(
        (m) => m.api === "electron.session (CSP / file:// guard)" && m.difficulty === "easy"
      )
    );
    const reqCh = report.ipcChannels.find((c) => c.channel === "rendererReq");
    assert.deepEqual(reqCh?.subActions, ["openFile", "saveFile", "watchFile"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scanner detects ws, custom protocol schemes, and WebContentsView, and scaffold wires them", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-ws-proto-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "ws-proto-app",
        main: "main.js",
        dependencies: { ws: "^8.18.0" },
        devDependencies: { electron: "^33.0.0" },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
const { protocol, WebContentsView, ipcMain } = require("electron");
protocol.registerSchemesAsPrivileged([{ scheme: "media" }]);
protocol.handle("myapp", () => new Response("ok"));
const view = new WebContentsView({});
ipcMain.handle("ping", () => "pong");
`
    );

    const report = runScan(dir);
    assert.ok(report.recommendedPlugins.includes("tauri-plugin-websocket"));
    assert.ok(report.recommendedCapabilities.includes("websocket:default"));
    assert.deepEqual(report.customSchemes, ["media", "myapp"]);
    assert.ok(report.apiMappings.some((m) => m.api === "electron.BrowserView"));
    assert.ok(report.apiMappings.some((m) => m.api === "pkg:ws"));

    // Verify scaffold wires tauri-plugin-websocket, register_uri_scheme_protocol, and optional browserArgs
    scaffoldProject({ targetDir: dir, browserArgs: "--disable-background-networking" });
    const libRs = readFileSync(join(dir, "src-tauri", "src", "lib.rs"), "utf8");
    assert.match(libRs, /tauri_plugin_websocket::init\(\)/);
    assert.match(libRs, /\.register_uri_scheme_protocol\("media"/);
    assert.match(libRs, /\.register_uri_scheme_protocol\("myapp"/);
    const conf = JSON.parse(readFileSync(join(dir, "src-tauri", "tauri.conf.json"), "utf8"));
    assert.equal(conf.app.windows[0].additionalBrowserArgs, "--disable-background-networking");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
