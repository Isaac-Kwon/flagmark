// Sandboxed preload (contextIsolation + sandbox): exposes the narrow window.pdfReviewerShell API and nothing
// else. Bundled to dist/preload.js (CommonJS; sandboxed preloads cannot be ES modules). Only `electron`'s
// contextBridge / ipcRenderer are used, both available in sandboxed preloads.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC, SHELL_GLOBAL, type PdfReviewerShell, type ShellEvent } from "./shellApi";

const info = ipcRenderer.sendSync(IPC.info) as { shellVersion: string; shellApi: number; os: string };

const api: PdfReviewerShell = {
  platform: Object.freeze({ isElectron: true as const, os: info.os }),
  shellVersion: info.shellVersion,
  shellApi: info.shellApi,
  booted: (releaseId) => ipcRenderer.invoke(IPC.booted, String(releaseId)),
  takeLaunchFiles: () => ipcRenderer.invoke(IPC.launchFiles),
  onEvent(cb) {
    const fn = (_e: IpcRendererEvent, ev: ShellEvent) => cb(ev);
    ipcRenderer.on(IPC.event, fn);
    return () => void ipcRenderer.removeListener(IPC.event, fn);
  },
  web: {
    check: () => ipcRenderer.invoke(IPC.webCheck),
    sizes: () => ipcRenderer.invoke(IPC.webSizes),
    download: () => ipcRenderer.invoke(IPC.webDownload),
    cancel: () => ipcRenderer.send(IPC.webCancel),
    apply: () => ipcRenderer.invoke(IPC.webApply),
  },
  shell: {
    check: () => ipcRenderer.invoke(IPC.shellCheck),
    download: () => ipcRenderer.invoke(IPC.shellDownload),
    cancel: () => ipcRenderer.send(IPC.shellCancel),
    apply: () => ipcRenderer.invoke(IPC.shellApply),
  },
};

contextBridge.exposeInMainWorld(SHELL_GLOBAL, api);
