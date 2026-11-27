const { app, BrowserWindow, ipcMain, dialog, clipboard, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const Store = require("electron-store");

const store = new Store({ name: "sample-notes" });

function notesDir() {
  return path.join(app.getPath("userData"), "notes");
}

async function ensureNotesDir() {
  await fs.mkdir(notesDir(), { recursive: true });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 960,
    height: 640,
    title: "Sample Notes",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

ipcMain.handle("notes:list", async () => {
  await ensureNotesDir();
  const entries = await fs.readdir(notesDir());
  return entries.filter((f) => f.endsWith(".md")).sort();
});

ipcMain.handle("notes:read", async (_event, name) => {
  await ensureNotesDir();
  const safeName = path.basename(String(name));
  return fs.readFile(path.join(notesDir(), safeName), "utf8");
});

ipcMain.handle("notes:save", async (_event, payload) => {
  await ensureNotesDir();
  const safeName = path.basename(String(payload.name));
  const target = path.join(notesDir(), safeName);
  await fs.writeFile(target, String(payload.content ?? ""), "utf8");
  store.set("lastOpened", safeName);
  return { ok: true, name: safeName };
});

ipcMain.handle("notes:delete", async (_event, name) => {
  await ensureNotesDir();
  const safeName = path.basename(String(name));
  await fs.unlink(path.join(notesDir(), safeName));
  return { ok: true };
});

ipcMain.handle("dialog:export", async (_event, content) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: "Export Note",
    defaultPath: "note.md",
  });
  if (canceled || !filePath) {
    return { exported: false };
  }
  await fs.writeFile(filePath, String(content ?? ""), "utf8");
  return { exported: true, filePath };
});

ipcMain.handle("system:info", async () => {
  return {
    platform: os.platform(),
    arch: os.arch(),
    lastOpened: store.get("lastOpened", null),
  };
});

ipcMain.on("clipboard:copy", (_event, text) => {
  clipboard.writeText(String(text ?? ""));
});

ipcMain.on("shell:openExternal", (_event, url) => {
  if (typeof url === "string" && url.startsWith("https://")) {
    shell.openExternal(url);
  }
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
