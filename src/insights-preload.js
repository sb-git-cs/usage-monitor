const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("insightsApi", {
  onProviders: (cb) => ipcRenderer.on("insights:providers", () => cb()),
  onTab: (cb) => ipcRenderer.on("insights:tab", (_e, tab) => cb(tab)),
  get: (days, tab, previous) => ipcRenderer.invoke("insights:get", days, tab, previous),
  action: (action, value) => ipcRenderer.invoke("insights:action", action, value),
  export: (format, days, model) => ipcRenderer.invoke("insights:export", format, days, model),
});
