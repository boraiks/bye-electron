import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { scaffoldProject, verifyProject } from "../dist/index.js";

test("scaffold auto-ports standard Electron IPC handlers deterministically to Rust", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-autoport-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "auto-app",
        version: "1.2.3",
        main: "main.js",
        devDependencies: { electron: "^33.0.0" },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
const { app, ipcMain, shell, clipboard, BrowserWindow } = require("electron");
const path = require("node:path");

ipcMain.handle("app:docs", () => app.getPath("documents"));
ipcMain.handle("app:version", () => app.getVersion());
ipcMain.on("app:quit", () => { app.quit(); });
ipcMain.on("url:open", (_e, url) => { if (url.startsWith("https://")) shell.openExternal(url); });
ipcMain.on("clip:write", (_e, text) => { clipboard.writeText(text); });
ipcMain.handle("clip:read", () => clipboard.readText());
ipcMain.handle("path:dir", (_e, p) => path.dirname(p));
ipcMain.on("win:fullscreen", () => {
  const w = BrowserWindow.getFocusedWindow();
  if (w) w.setFullScreen(!w.isFullScreen());
});
ipcMain.on("rpc", (_e, args) => {
  switch (args.action) {
    case "isPluginsEnabled": ret = false; break;
    case "isFullscreen": ret = win.isFullScreen(); break;
    case "customDomain": doComplexStuff(); break;
  }
});
`
    );

    const res = scaffoldProject({ targetDir: dir });
    assert.equal(res.autoPortedCommands.length, 8);
    assert.equal(res.autoPortedSubActions, 2);

    const rs = readFileSync(join(dir, "src-tauri", "src", "commands.rs"), "utf8");
    assert.match(rs, /use tauri::\{AppHandle, Manager, WebviewWindow\};/);
    assert.match(rs, /use tauri_plugin_opener::OpenerExt;/);
    assert.match(rs, /use tauri_plugin_clipboard_manager::ClipboardExt;/);
    assert.match(rs, /app\.path\(\)\.document_dir\(\)/);
    assert.match(rs, /app\.package_info\(\)\.version/);
    assert.match(rs, /app\.exit\(0\)/);
    assert.match(rs, /url\.starts_with\("https:\/\/"\)/);
    assert.match(rs, /window\.set_fullscreen\(next\)/);
    assert.match(rs, /"isPluginsEnabled" => \{\s*Ok\(json!\(false\)\)/);
    assert.match(rs, /"customDomain" => Err\("UNIMPLEMENTED: rpc\.customDomain"/);

    const verify = verifyProject({ targetDir: dir });
    assert.equal(verify.portProgress.totalCommands, 9);
    assert.equal(verify.portProgress.implementedCommands, 8);
    assert.equal(verify.portProgress.autoPortedCommands, 8);
    assert.equal(verify.verdict, "IN_PROGRESS"); // rpc still has customDomain stub
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scaffold --no-autoport emits pure stubs and verify catches todo!/panic!/unsafe", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-no-autoport-"));
  try {
    cpSync(resolve("fixtures/sample-notes"), dir, { recursive: true });
    const res = scaffoldProject({ targetDir: dir, noAutoPort: true });
    assert.equal(res.autoPortedCommands.length, 0);

    const cmdPath = join(dir, "src-tauri", "src", "commands.rs");
    const src = readFileSync(cmdPath, "utf8");
    assert.ok(!src.includes("auto-ported by bye-electron"));

    // Replace one stub with panic!("not implemented") and an unsafe block to verify gate catches both
    const tampered = src.replace(
      /Err\("UNIMPLEMENTED: port Electron IPC channel 'clipboard:copy'[^"]*"\.to_string\(\)\)/,
      'unsafe { std::hint::black_box(1); }\n    panic!("not implemented yet")'
    );
    writeFileSync(cmdPath, tampered, "utf8");

    const v = verifyProject({ targetDir: dir });
    const clip = v.portProgress.commands.find((c) => c.rustCommand === "clipboard_copy");
    assert.equal(clip?.implemented, false);
    assert.equal(v.portProgress.unsafeBlockCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("autoport resolves helper calls after guard calls and lowers fs.stat/isWritable/existsSync", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-autoport-fs-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "fs-app", main: "main.js", devDependencies: { electron: "^33.0.0" } })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
const fs = require("node:fs");
const fsProm = fs.promises;
const path = require("node:path");
const { ipcMain } = require("electron");
function reqStr(x) { if (!x) throw new Error("bad"); }
function dirname(p) { return path.dirname(p); }
async function fileStat(f) { return await fsProm.stat(f); }
async function isFileWritable(f) {
  try { await fsProm.access(f, fs.constants.W_OK); return true; } catch { return false; }
}
ipcMain.handle("fs:exists", (_e, p) => fs.existsSync(p));
ipcMain.on("rpc", async (_e, args) => {
  switch (args.action) {
    case "dirname":
      reqStr(args.path);
      ret = dirname(args.path);
      break;
    case "fileStat":
      reqStr(args.file);
      ret = await fileStat(args.file);
      break;
    case "isFileWritable":
      reqStr(args.file);
      ret = await isFileWritable(args.file);
      break;
  }
});
`
    );

    const res = scaffoldProject({ targetDir: dir });
    assert.equal(res.autoPortedCommands.length, 2); // fs_exists AND rpc (all 3 sub-actions!)
    assert.equal(res.autoPortedSubActions, 3);

    const rs = readFileSync(join(dir, "src-tauri", "src", "commands.rs"), "utf8");
    assert.match(rs, /use std::path::Path;/);
    assert.match(rs, /use std::time::UNIX_EPOCH;/);
    assert.match(rs, /std::fs::metadata\(p\)/);
    assert.match(rs, /OpenOptions::new\(\)\.write\(true\)/);

    const v = verifyProject({ targetDir: dir });
    assert.equal(v.verdict, "VERIFIED");
    assert.equal(v.portProgress.implementedCommands, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify scans multi-file src-tauri/src/*.rs modules and fails on invalid tauri.conf.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-multifile-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "multi-rs", main: "main.js", devDependencies: { electron: "^33.0.0" } })
    );
    writeFileSync(
      join(dir, "main.js"),
      `const { ipcMain } = require("electron"); ipcMain.handle("ping", () => "pong");`
    );
    scaffoldProject({ targetDir: dir });

    // Move command impl into a separate Rust module file under src-tauri/src/
    writeFileSync(
      join(dir, "src-tauri", "src", "commands.rs"),
      `pub use crate::handlers::*;\n`
    );
    writeFileSync(
      join(dir, "src-tauri", "src", "handlers.rs"),
      `#[tauri::command]\npub async fn ping() -> Result<serde_json::Value, String> { Ok(serde_json::json!("pong")) }\n`
    );

    const ok = verifyProject({ targetDir: dir });
    assert.equal(ok.verdict, "VERIFIED");

    // Break tauri.conf.json -> must fail strict audit
    writeFileSync(join(dir, "src-tauri", "tauri.conf.json"), "{ invalid json");
    const broken = verifyProject({ targetDir: dir });
    assert.equal(broken.configChecks.tauriConfValid, false);
    assert.equal(broken.verdict, "FAILED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v0.2 autoport lowers fs/dialog/store/nativeTheme, migrates builder config, and generates Rust replay harness", () => {
  const dir = mkdtempSync(join(tmpdir(), "bye-electron-v02-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "v02-unit",
        version: "2.1.0",
        main: "main.js",
        dependencies: { "electron-store": "^9.0.0", "auto-launch": "^5.0.6" },
        devDependencies: { electron: "^34.0.0" },
        build: {
          appId: "com.acme.v02unit",
          productName: "V02 Unit",
          fileAssociations: [{ ext: "note", name: "Note", mimeType: "text/plain" }],
        },
      })
    );
    writeFileSync(
      join(dir, "main.js"),
      `
const { ipcMain, dialog, nativeTheme, app } = require("electron");
const fs = require("node:fs");
const Store = require("electron-store");
const store = new Store();
const CH = { READ: "f:read", WRITE: "f:write", LIST: "f:list", MK: "f:mk", RM: "f:rm" };
app.requestSingleInstanceLock();
ipcMain.handle(CH.READ, (_e, p) => fs.readFileSync(p, "utf8"));
ipcMain.handle(CH.WRITE, (_e, p, c) => fs.writeFileSync(p, c, "utf8"));
ipcMain.handle(CH.LIST, (_e, d) => fs.readdirSync(d));
ipcMain.handle(CH.MK, (_e, d) => fs.mkdirSync(d, { recursive: true }));
ipcMain.handle(CH.RM, (_e, p) => fs.unlinkSync(p));
ipcMain.handle("ui:dark", () => nativeTheme.shouldUseDarkColors);
ipcMain.handle("dlg:open", () => dialog.showOpenDialog({ properties: ["openFile"] }));
ipcMain.handle("dlg:save", () => dialog.showSaveDialog({ title: "Save" }));
ipcMain.handle("dlg:msg", (_e, o) => dialog.showMessageBox(o));
ipcMain.handle("kv:get", (_e, k) => store.get(k));
ipcMain.handle("kv:set", (_e, k, v) => store.set(k, v));
ipcMain.handle("kv:del", (_e, k) => store.delete(k));
ipcMain.handle("kv:has", (_e, k) => store.has(k));
`
    );

    const scaf = scaffoldProject({ targetDir: dir });
    assert.equal(scaf.autoPortedCommands.length, 13);
    assert.equal(scaf.identifier, "com.acme.v02unit");
    assert.equal(scaf.appName, "V02 Unit");

    const conf = JSON.parse(readFileSync(join(dir, "src-tauri", "tauri.conf.json"), "utf8"));
    assert.equal(conf.identifier, "com.acme.v02unit");
    assert.equal(conf.productName, "V02 Unit");
    assert.deepEqual(conf.bundle.fileAssociations[0].ext, ["note"]);

    const cargo = readFileSync(join(dir, "src-tauri", "Cargo.toml"), "utf8");
    assert.match(cargo, /opt-level = "z"/);
    assert.match(cargo, /\[dev-dependencies\]/);
    assert.match(cargo, /features = \["test"\]/);
    assert.match(cargo, /tauri-plugin-autostart = "2"/);
    assert.match(cargo, /tauri-plugin-single-instance = "2"/);

    const libRs = readFileSync(join(dir, "src-tauri", "src", "lib.rs"), "utf8");
    assert.match(libRs, /^pub mod commands;/m);

    const cmdRs = readFileSync(join(dir, "src-tauri", "src", "commands.rs"), "utf8");
    assert.match(cmdRs, /pub async fn kv_get<R: tauri::Runtime>\(app: AppHandle<R>/);
    assert.match(cmdRs, /use tauri_plugin_dialog::DialogExt;/);
    assert.match(cmdRs, /use tauri_plugin_store::StoreExt;/);
    assert.match(cmdRs, /tauri::Theme::Dark/);

    const replayRs = readFileSync(
      join(dir, "src-tauri", "tests", "bye_electron_replay.rs"),
      "utf8"
    );
    assert.match(replayRs, /tauri::test::mock_builder\(\)/);
    assert.match(replayRs, /"f:read" \| "f_read"/);
    assert.match(replayRs, /"kv:get" \| "kv_get"/);
    assert.match(replayRs, /package_info_mut\(\)/);

    const v = verifyProject({ targetDir: dir });
    assert.equal(v.verdict, "VERIFIED");
    assert.equal(v.portProgress.implementedCommands, 13);
    assert.equal(v.portProgress.autoPortedCommands, 13);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
