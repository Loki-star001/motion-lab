const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("motionLabDesktop", {
  isDesktop: true,
  transport: "ipc",
  stageOrigin: "ml-stage://host",
  invoke: (action, payload, projectEpoch) =>
    ipcRenderer.invoke("ml:invoke", action, payload, projectEpoch || ""),
  onEvent: (callback) => {
    const listener = (_event, data) => {
      try {
        callback(data);
      } catch {
        // ignore callback error
      }
    };
    ipcRenderer.on("ml:event", listener);
    return () => ipcRenderer.removeListener("ml:event", listener);
  },
  pickFolder: () => ipcRenderer.invoke("ml:pick-folder"),
  pickNewProjectFolder: () => ipcRenderer.invoke("ml:pick-new-project-folder"),
  pickFile: () => ipcRenderer.invoke("ml:pick-file"),
  pickSaveMp4: (defaultFilename) => ipcRenderer.invoke("ml:pick-save-mp4", defaultFilename),
  revealInFolder: (filePath) => ipcRenderer.invoke("ml:reveal-in-folder", filePath),
  openPath: (dirPath) => ipcRenderer.invoke("ml:open-path", dirPath),
  copyText: (text) => ipcRenderer.invoke("ml:copy-text", text),
  setTheme: (theme) => ipcRenderer.invoke("ml:set-theme", theme),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
});
