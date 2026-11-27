import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
