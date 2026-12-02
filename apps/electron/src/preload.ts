// Sandboxed preload (contextIsolation + sandbox): exposes the narrow window.pdfReviewerShell API and nothing
// else. Bundled to dist/preload.js (CommonJS; sandboxed preloads cannot be ES modules). Only `electron`'s
// contextBridge / ipcRenderer / webUtils are used, all available in sandboxed preloads.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import { IPC, SHELL_GLOBAL, type AiHttpEvent, type PdfReviewerShell, type ShellEvent } from "./shellApi";

const info = ipcRenderer.sendSync(IPC.info) as { shellVersion: string; shellApi: number; os: string };

// AI bridge: one listener dispatches main-process events to the sink of each request.
const aiSinks = new Map<string, (e: AiHttpEvent) => void>();
let aiListening = false;
let aiCounter = 0;
const newAiId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `ai-${Date.now().toString(36)}-${(aiCounter++).toString(36)}-${Math.random().toString(36).slice(2)}`);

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
  latex: {
    notePdf(file) {
      // The path goes straight to the main process; the page never sees it.
      try {
        const p = file instanceof File ? webUtils.getPathForFile(file) : "";
        if (p) ipcRenderer.send(IPC.latexNote, p);
      } catch {
        /* not a file from disk */
      }
    },
    find: (sha256) => ipcRenderer.invoke(IPC.latexFind, String(sha256)),
    choose: (sha256) => ipcRenderer.invoke(IPC.latexChoose, String(sha256)),
    load: (sha256) => ipcRenderer.invoke(IPC.latexLoad, String(sha256)),
    write: (token, edits) => ipcRenderer.invoke(IPC.latexWrite, String(token), edits),
    writeComments: (token, name, text, original) => ipcRenderer.invoke(IPC.latexWriteComments, String(token), String(name), String(text), original),
    readComments: (token, name) => ipcRenderer.invoke(IPC.latexReadComments, String(token), String(name)),
  },
  debug: {
    shellLog: () => ipcRenderer.invoke(IPC.debugShellLog),
    setLogging: (cfg) => ipcRenderer.invoke(IPC.debugSetLogging, { recording: !!cfg?.recording, level: String(cfg?.level) }),
  },
  ai: {
    saveProvider: (p) => ipcRenderer.invoke(IPC.aiSave, { id: String(p?.id), baseUrl: String(p?.baseUrl), key: p?.key === undefined ? undefined : p.key === null ? null : String(p.key) }),
    removeProvider: (id) => ipcRenderer.invoke(IPC.aiRemove, String(id)),
    keyedProviders: () => ipcRenderer.invoke(IPC.aiKeyed),
    request(req, sink) {
      if (!aiListening) {
        aiListening = true;
        ipcRenderer.on(IPC.aiEvent, (_e: IpcRendererEvent, m: { id: string; event: AiHttpEvent }) => {
          const s = aiSinks.get(m?.id);
          if (!s) return;
          if (m.event.type === "end" || m.event.type === "error") aiSinks.delete(m.id);
          try {
            s(m.event);
          } catch {
            /* a throwing sink must not break the dispatcher */
          }
        });
      }
      const id = newAiId();
      aiSinks.set(id, sink);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req?.headers ?? {})) headers[String(k)] = String(v);
      ipcRenderer.send(IPC.aiRequest, {
        id,
        req: { providerId: String(req?.providerId), url: String(req?.url), method: String(req?.method), headers, body: req?.body === undefined ? undefined : String(req.body) },
      });
      return id;
    },
    abort(requestId) {
      const id = String(requestId);
      aiSinks.delete(id);
      ipcRenderer.send(IPC.aiAbort, id);
    },
  },
};

contextBridge.exposeInMainWorld(SHELL_GLOBAL, api);
