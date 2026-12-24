import { contextBridge, ipcRenderer, webUtils } from 'electron'

contextBridge.exposeInMainWorld('ck', {
  call: (method: string, args: unknown[]) => ipcRenderer.invoke('ck', method, args),
  on: (channel: string, listener: (payload: unknown) => void) => {
    const handler = (_event: unknown, name: string, payload: unknown) => name === channel && listener(payload)
    ipcRenderer.on('ck-event', handler)
    return () => ipcRenderer.off('ck-event', handler)
  },
  pathOf: (file: File) => webUtils.getPathForFile(file)
})
