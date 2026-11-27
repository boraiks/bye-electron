const listEl = document.getElementById("note-list");
const nameEl = document.getElementById("note-name");
const bodyEl = document.getElementById("note-body");
const statusEl = document.getElementById("status");

async function refreshList() {
  const notes = await window.notesAPI.listNotes();
  listEl.innerHTML = "";
  for (const name of notes) {
    const li = document.createElement("li");
    li.textContent = name;
    li.addEventListener("click", async () => {
      nameEl.value = name;
      bodyEl.value = await window.notesAPI.readNote(name);
      statusEl.textContent = `Loaded ${name}`;
    });
    listEl.appendChild(li);
  }
}

document.getElementById("save-btn").addEventListener("click", async () => {
  const res = await window.notesAPI.saveNote({
    name: nameEl.value,
    content: bodyEl.value,
  });
  statusEl.textContent = `Saved ${res.name}`;
  await refreshList();
});

document.getElementById("copy-btn").addEventListener("click", () => {
  window.notesAPI.copyText(bodyEl.value);
  statusEl.textContent = "Copied to clipboard";
});

document.getElementById("export-btn").addEventListener("click", async () => {
  const res = await window.notesAPI.exportNote(bodyEl.value);
  statusEl.textContent = res.exported ? `Exported to ${res.filePath}` : "Canceled";
});

refreshList().catch((err) => {
  statusEl.textContent = String(err);
});
