const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dusk', {
  send: (ch, ...a) => ipcRenderer.send(ch, ...a),
  invoke: (ch, ...a) => ipcRenderer.invoke(ch, ...a),
  on: (ch, cb) => ipcRenderer.on(ch, (_e, ...a) => cb(...a)),
});
