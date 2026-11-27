const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("notesAPI", {
  listNotes: () => ipcRenderer.invoke("notes:list"),
  readNote: (name) => ipcRenderer.invoke("notes:read", name),
  saveNote: (payload) => ipcRenderer.invoke("notes:save", payload),
  deleteNote: (name) => ipcRenderer.invoke("notes:delete", name),
  exportNote: (content) => ipcRenderer.invoke("dialog:export", content),
  getSystemInfo: () => ipcRenderer.invoke("system:info"),
  copyText: (text) => ipcRenderer.send("clipboard:copy", text),
  openLink: (url) => ipcRenderer.send("shell:openExternal", url),
});
