const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("yourpart", {
  engineStatus: () => ipcRenderer.invoke("engines:status"),
  openDialog: () => ipcRenderer.invoke("dialog:open"),
  startRecognition: (options) => ipcRenderer.invoke("ocr:start", options),
  preview: (options) => ipcRenderer.invoke("score:preview", options),
  render: (options) => ipcRenderer.invoke("score:render", options),
  save: (options) => ipcRenderer.invoke("file:save", options),
  reveal: (filePath) => ipcRenderer.invoke("file:reveal", filePath),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path ?? null;
    }
  },
  onJobEvent: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("job:event", listener);
    return () => ipcRenderer.removeListener("job:event", listener);
  },
});
