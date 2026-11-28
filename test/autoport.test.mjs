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
