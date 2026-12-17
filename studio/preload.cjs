const { contextBridge, ipcRenderer } = require('electron')

const call = name => (...args) => ipcRenderer.invoke('manuscript:' + name, ...args)
const listen = name => callback => ipcRenderer.on('manuscript:' + name, () => callback())

contextBridge.exposeInMainWorld('manuscript', {
  open: call('open'),
  activate: call('activate'),
  chooseBib: call('choose-bib'),
  bib: call('bib'),
  save: call('save'),
  confirm: call('confirm'),
  close: () => ipcRenderer.send('manuscript:close'),
  onClose: listen('request-close'),
  onBibChange: listen('bib-changed'),
})
