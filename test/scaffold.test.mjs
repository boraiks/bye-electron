import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import vm from "node:vm";
import { scaffoldProject } from "../dist/index.js";

test("scaffold generates valid Tauri v2 files, plugins, commands, and working frontend shim", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-scaffold-"));
  try {
    cpSync(resolve("fixtures/sample-notes"), dir, { recursive: true });

    const res = scaffoldProject({ targetDir: dir });
    assert.equal(res.crateName, "sample_notes");
    assert.equal(res.identifier, "com.byeelectron.sample-notes");
    assert.equal(res.ipcCommands.length, 9); // 8 IPC channels + bye_electron_health
    assert.deepEqual(res.bridgeNamespaces, ["notesAPI"]);

    const cargo = readFileSync(join(dir, "src-tauri/Cargo.toml"), "utf8");
    assert.match(cargo, /tauri = \{ version = "2"/);
    assert.match(cargo, /tauri-plugin-dialog = "2"/);
    assert.match(cargo, /tauri-plugin-store = "2"/);

    const conf = JSON.parse(readFileSync(join(dir, "src-tauri/tauri.conf.json"), "utf8"));
    assert.equal(conf.build.frontendDist, "../src/renderer");
    assert.equal(conf.app.withGlobalTauri, true);

    const caps = JSON.parse(
      readFileSync(join(dir, "src-tauri/capabilities/default.json"), "utf8")
    );
    assert.ok(caps.permissions.includes("dialog:default"));
    assert.ok(caps.permissions.includes("store:default"));

    const commandsRs = readFileSync(join(dir, "src-tauri/src/commands.rs"), "utf8");
    assert.match(commandsRs, /pub async fn notes_save\(/);
    assert.match(commandsRs, /pub fn bye_electron_health\(\)/);

    const libRs = readFileSync(join(dir, "src-tauri/src/lib.rs"), "utf8");
    assert.match(libRs, /tauri_plugin_dialog::init\(\)/);
    assert.match(libRs, /commands::notes_save,/);

    // Valid PNG and ICO placeholder icons must be generated for Windows/macOS/Linux tauri-build
    const pngBytes = readFileSync(join(dir, "src-tauri/icons/icon.png"));
    assert.equal(pngBytes[0], 137);
    assert.equal(pngBytes[1], 80);
    assert.equal(pngBytes[2], 78);
    assert.equal(pngBytes[3], 71);
    const icoBytes = readFileSync(join(dir, "src-tauri/icons/icon.ico"));
    assert.equal(icoBytes.readUInt16LE(0), 0);
    assert.equal(icoBytes.readUInt16LE(2), 1);

    // Frontend shim must also be placed directly inside frontendDist when present
    assert.equal(existsSync(join(dir, "src/renderer/electron-shim.js")), true);

    // Second run without --force must skip existing src-tauri files
    const second = scaffoldProject({ targetDir: dir });
    const skippedCargo = second.files.find((f) => f.relPath === "src-tauri/Cargo.toml");
    assert.equal(skippedCargo?.action, "skipped");

    // Execute generated frontend shim in a VM with mocked window.__TAURI__
    const shimCode = readFileSync(join(dir, ".bye-electron/bridge/electron-shim.js"), "utf8");
    const calls = [];
    const sandbox = {
      window: {
        __TAURI__: {
          core: {
            invoke: async (cmd, args) => {
              calls.push({ cmd, args });
              return { ok: true, cmd };
            },
          },
          event: {
            listen: async () => () => {},
          },
        },
      },
    };
    vm.runInNewContext(shimCode, sandbox);
    assert.ok(sandbox.window.notesAPI);
    const out = await sandbox.window.notesAPI.saveNote({ name: "a.md", content: "hi" });
    assert.deepEqual(JSON.parse(JSON.stringify(out)), { ok: true, cmd: "notes_save" });
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
      cmd: "notes_save",
      args: { payload: { name: "a.md", content: "hi" } },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scaffold --dry-run does not write files", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-dry-"));
  try {
    cpSync(resolve("fixtures/sample-notes"), dir, { recursive: true });
    const res = scaffoldProject({ targetDir: dir, dryRun: true });
    assert.ok(res.files.length >= 9);
    assert.equal(existsSync(join(dir, "src-tauri")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scaffold generates match-action Rust dispatcher, release profile, and callback+once shim", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-drawio-style-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "drawio-like",
        version: "1.0.0",
        main: "main.js",
        dependencies: { "electron-updater": "^6.0.0" },
        devDependencies: { electron: "^33.0.0" },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
const { ipcMain } = require("electron");
ipcMain.on("rendererReq", (e, args) => {
  switch (args.action) {
    case "openFile": return "opened";
    case "saveFile": return "saved";
  }
});
`
    );
    writeFileSync(
      join(dir, "preload.js"),
      `
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("electron", {
  request: (msg, cb, err) => ipcRenderer.send("rendererReq", msg),
  listenOnce: (action, cb) => ipcRenderer.once(action, (_e, a) => cb(a)),
});
contextBridge.exposeInMainWorld("process", {
  type: process.type,
  versions: process.versions,
});
`
    );

    scaffoldProject({ targetDir: dir });

    const cargo = readFileSync(join(dir, "src-tauri/Cargo.toml"), "utf8");
    assert.match(cargo, /\[profile\.release\]/);
    assert.match(cargo, /lto = true/);
    assert.match(cargo, /strip = true/);

    const tauriConf = JSON.parse(readFileSync(join(dir, "src-tauri/tauri.conf.json"), "utf8"));
    assert.deepEqual(tauriConf.plugins?.updater, { pubkey: "", endpoints: [] });

    const commandsRs = readFileSync(join(dir, "src-tauri/src/commands.rs"), "utf8");
    assert.match(commandsRs, /match action(\.as_str\(\))? \{/);
    assert.match(commandsRs, /"openFile" =>/);
    assert.match(commandsRs, /"saveFile" =>/);

    const shimCode = readFileSync(join(dir, ".bye-electron/bridge/electron-shim.js"), "utf8");
    let onceRegistered = null;
    const calls = [];
    const sandbox = {
      window: {
        __TAURI__: {
          core: {
            invoke: async (cmd, args) => {
              calls.push({ cmd, args });
              if (args.payload?.action === "failMe") throw new Error("boom");
              return { ok: true, action: args.payload?.action };
            },
          },
          event: {
            once: async (ch, fn) => {
              onceRegistered = ch;
              fn({ payload: "ready-payload" });
              return () => {};
            },
          },
        },
      },
    };
    vm.runInNewContext(shimCode, sandbox);

    assert.equal(sandbox.window.process.type, "renderer");
    assert.equal(typeof sandbox.window.process.versions, "object");

    // Test callback-style success + stripping non-serializable function props (e.g. watchFile listener)
    let cbResult = null;
    await sandbox.window.electron.request(
      { action: "openFile", path: "a.drawio", listener: () => {} },
      (res) => { cbResult = res; },
      () => {}
    );
    assert.deepEqual(JSON.parse(JSON.stringify(cbResult)), { ok: true, action: "openFile" });
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
      cmd: "renderer_req",
      args: { payload: { action: "openFile", path: "a.drawio" } },
    });

    // Test callback-style error path
    let errMsg = null;
    await sandbox.window.electron
      .request({ action: "failMe" }, () => {}, (msg) => { errMsg = msg; })
      .catch(() => {});
    assert.equal(errMsg, "boom");

    // Test listenOnce uses event.once
    let oncePayload = null;
    await sandbox.window.electron.listenOnce("app-ready", (p) => { oncePayload = p; });
    assert.equal(onceRegistered, "app-ready");
    assert.equal(oncePayload, "ready-payload");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
