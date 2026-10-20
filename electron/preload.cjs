// The only bridge between the page and the desktop app: a small, fixed API on window.desk.
// The page never gets Node.js or Electron itself.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desk", {
  info: () => ipcRenderer.invoke("desk:info"),
  getUpdate: () => ipcRenderer.invoke("desk:get-update"),
  checkUpdate: () => ipcRenderer.invoke("desk:check-update"),
  applyUpdate: (opts) => ipcRenderer.invoke("desk:apply-update", opts),
  onUpdate(fn) {
    const h = (_e, s) => fn(s);
    ipcRenderer.on("desk:update", h);
    return () => ipcRenderer.removeListener("desk:update", h);
  },
  onOpenUpdate(fn) {
    const h = () => fn();
    ipcRenderer.on("desk:open-update", h);
    return () => ipcRenderer.removeListener("desk:open-update", h);
  },
  setTheme: (mode) => ipcRenderer.send("desk:theme", mode),
  nav: (dir) => ipcRenderer.send("desk:nav", dir),
});
