// Contract between the Electron shell (preload, exposed as window.pdfReviewerShell) and the web app
// (apps/web/src/platform/electron.ts). Types only: imported by both sides, so it must stay dependency-free.
//
// The renderer never gets Node or Electron objects: every call is a narrow IPC request answered by the main
// process (spec §12.4 "렌더러는 preload의 좁은 IPC API만 쓴다").

/** Name of the global the preload exposes with contextBridge.exposeInMainWorld. */
export const SHELL_GLOBAL = "pdfReviewerShell";

export interface ShellReleaseNote {
  version: string;
  date?: string;
  en: string;
  ko: string;
}

/** A verified web release (release-manifest.json) as seen by the shell. */
export interface WebReleaseInfo {
  /** `${version}+${build}` (same id as the PWA's IndexedDB records). */
  id: string;
  version: string;
  build: string;
  released: string;
  minShell: number;
  notes: ShellReleaseNote[];
  /** npm packages the release ships, "name@version" (from the signed manifest; absent before web 0.14.0). */
  packages?: string[];
}

export type WebErrorCode =
  /** This shell has no web-signing public key: web updates are disabled (fail closed). */
  | "no-keys"
  /** The host published no release-manifest.json.sig. */
  | "unsigned"
  /** The signature does not verify with any embedded public key. */
  | "bad-signature"
  /** The manifest is malformed (or lists unsafe paths). */
  | "invalid"
  /** Network / HTTP error. */
  | "network"
  /** Another download or apply is running. */
  | "busy"
  /** Nothing verified to download / apply (check first). */
  | "no-update"
  /** The release needs a newer shell (manifest minShell > shellApi). */
  | "needs-shell"
  /** A file failed to download or did not match its SHA-256. */
  | "download"
  | "cancelled";

export type WebCheckResult =
  | {
      ok: true;
      /** Latest published release, or null when it is not newer than the active layer (downgrades are ignored). */
      latest: WebReleaseInfo | null;
      /** Release the shell serves to newly loaded windows right now. */
      active: { id: string; version: string; embedded: boolean };
      /** Every file of `latest` is stored locally. */
      complete: boolean;
      /** `latest.minShell` is higher than this shell's API: advise a shell update instead. */
      needsShell: boolean;
    }
  | { ok: false; code: WebErrorCode; detail: string };

export interface ShellSizes {
  current: number | null;
  after: number;
  download: number;
  downloadGz: number;
  downloadFiles: number;
}

export interface ShellProgress {
  bytes: number;
  total: number;
  files: number;
  filesTotal: number;
}

export type ShellUpdateCheck =
  /** Auto-update is not possible in this build (unpackaged/dev, updater module missing). */
  | { status: "unavailable"; reason: string }
  | { status: "uptodate" }
  | {
      status: "available";
      version: string;
      size: number | null;
      /** False: the platform cannot self-update (unsigned macOS, deb/rpm): offer the download page. */
      autoUpdate: boolean;
      downloaded: boolean;
      /**
       * npm packages of this shell and of the new one ("name@version"): `current` from build-info.json, `next`
       * from the Release asset shell-packages.json. Null when unknown. Absent from shells before 0.3.0.
       */
      packages?: { current: string[] | null; next: string[] | null };
    }
  | { status: "error"; detail: string };

export interface ActionResult {
  ok: boolean;
  code?: WebErrorCode | "unavailable" | "error";
  detail?: string;
}

export type ShellEvent =
  | { kind: "web-progress"; progress: ShellProgress }
  | { kind: "shell-progress"; progress: ShellProgress }
  | { kind: "shell-downloaded"; version: string }
  | { kind: "web-rolled-back"; from: string; to: string };

export interface BootReply {
  /** Set when a downloaded web layer failed to boot and the shell fell back to the embedded one (§12.4). */
  rolledBack: { from: string; to: string } | null;
}

export interface LaunchFile {
  name: string;
  data: Uint8Array;
}

/** How the shell found the main .tex file of a PDF (§10.8). */
export type LatexHow = "remembered" | "synctex" | "fls" | "map" | "name" | "single" | "chosen";

export interface LatexFindResult {
  /** The shell knows where this PDF is on disk (opened from a file, not from a stored copy). */
  pdfKnown: boolean;
  /** The selected main file (absolute path, for display), or null when none was found. */
  main: { path: string; how: LatexHow } | null;
}

export interface LatexProjectData {
  /** Write handle for this loaded project (valid until the window closes or another project is loaded). */
  token: string;
  /** Absolute folder of the main file (for display). */
  root: string;
  /** Main file name; also its key in `files`. */
  main: string;
  /** Main file and every file it includes; keys are posix paths relative to `root` ("../x.tex" outside it). */
  files: { key: string; text: string; writable: boolean }[];
  git: { repo: boolean; dirty: string[] };
}

export interface LatexWriteEdit {
  key: string;
  /** Text the edit was planned from: the write is refused when the file changed since. */
  original: string;
  updated: string;
}

export type LatexWriteResult =
  | { ok: true; written: number; backups: boolean }
  | { ok: false; code: "forbidden" | "changed" | "io" | "no-project"; detail: string };

/**
 * Placeholder the page puts where an AI provider's key belongs (x-api-key / Authorization header values). The main
 * process replaces it with the stored key, so the key never reaches the page (docs/LLM.md A.2).
 */
export const AI_KEY_PLACEHOLDER = "pdfr-stored-key";

export interface AiProviderEndpoint {
  /** Provider id chosen by the page (stable across sessions). */
  id: string;
  /** Requests for this provider must start with this URL (http: or https:). */
  baseUrl: string;
  /** string: store (encrypted with safeStorage) · null: forget the stored key · undefined: keep the stored key. */
  key?: string | null;
}

export type AiSaveResult =
  /** `persisted` false: the OS offers no encryption (safeStorage), so the key is kept in memory until the app quits. */
  | { ok: true; hasKey: boolean; persisted: boolean }
  | { ok: false; detail: string };

export interface AiHttpRequest {
  /** Provider whose endpoint (and key) this request uses. */
  providerId: string;
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}

export type AiHttpEvent =
  | { type: "head"; status: number; statusText: string; headers: Record<string, string> }
  | { type: "chunk"; data: Uint8Array }
  | { type: "end" }
  | { type: "error"; message: string };

/** One line of the main-process debug log. */
export interface ShellLogEntry {
  /** Epoch milliseconds. */
  t: number;
  level: "debug" | "info" | "warn" | "error";
  msg: string;
}

export interface PdfReviewerShell {
  readonly platform: { readonly isElectron: true; readonly os: string };
  /** Shell (installer) version, e.g. "1.2.0". */
  readonly shellVersion: string;
  /** Shell API level compared with release-manifest.json `minShell`. */
  readonly shellApi: number;
  /** The page booted successfully (§12.3 step 6). Cancels the 15 s fallback watchdog for its layer. */
  booted(releaseId: string): Promise<BootReply>;
  /** PDFs the OS asked this window to open (file association / second instance). Each is handed out once. */
  takeLaunchFiles(): Promise<LaunchFile[]>;
  /** Progress and notices pushed by the main process. Returns an unsubscribe function. */
  onEvent(cb: (e: ShellEvent) => void): () => void;
  web: {
    check(): Promise<WebCheckResult>;
    sizes(): Promise<ShellSizes | null>;
    download(): Promise<ActionResult>;
    cancel(): void;
    /** Switch the active pointer to the downloaded release. The caller reloads its windows afterwards. */
    apply(): Promise<ActionResult>;
  };
  shell: {
    check(): Promise<ShellUpdateCheck>;
    download(): Promise<ActionResult>;
    cancel(): void;
    /** Restart into the downloaded installer, or open the download page where self-update is impossible. */
    apply(): Promise<ActionResult>;
  };
  /**
   * LaTeX sources of the open PDF (§10.8; shellApi >= 2, absent in older shells). PDFs are named by their sha256:
   * the page never sees a file path it could pass back, and it can only write files the shell loaded itself.
   */
  readonly latex?: {
    /** Tell the shell where an opened PDF file lives (the path is read in the preload and never reaches the page). */
    notePdf(file: File): void;
    /** Find (or recall) the main .tex file of the PDF with this sha256 and select it. */
    find(sha256: string): Promise<LatexFindResult>;
    /** Native file dialog (in the PDF's folder when known) to choose the main .tex file; remembered per PDF. */
    choose(sha256: string): Promise<LatexFindResult>;
    /** Read the selected main file and every file it includes, plus the git state of its folder. */
    load(sha256: string): Promise<LatexProjectData | null>;
    /** Write planned edits to files of the loaded project (all checked first; `.bak` outside git). */
    write(token: string, edits: LatexWriteEdit[]): Promise<LatexWriteResult>;
    /**
     * Create or replace the comments file `name` (a plain `*.tex` name, written next to the main file). `original` is
     * its current text (null: it must not exist yet); an existing file is only replaced when the shell generated it.
     */
    writeComments(token: string, name: string, text: string, original: string | null): Promise<LatexWriteResult>;
    /** Current text of the comments file `name` next to the main file, or null when there is none. */
    readComments(token: string, name: string): Promise<string | null>;
  };
  /**
   * AI provider requests made by the main process (docs/LLM.md A.2–A.3; shellApi >= 3, absent in older shells).
   * No CORS, mixed-content or local-network limits apply, and keys stay in the main process (safeStorage).
   */
  readonly ai?: {
    /** Register / update a provider endpoint and its key. */
    saveProvider(p: AiProviderEndpoint): Promise<AiSaveResult>;
    removeProvider(id: string): Promise<void>;
    /** Ids of the providers that have a key stored (or held in memory). */
    keyedProviders(): Promise<string[]>;
    /**
     * Start an HTTP request for a registered provider; `url` must start with its baseUrl. Header values may contain
     * AI_KEY_PLACEHOLDER. Events arrive in order: head, chunk*, end — or error at any point. Returns a request id.
     */
    request(req: AiHttpRequest, sink: (e: AiHttpEvent) => void): string;
    abort(requestId: string): void;
  };
  /**
   * Debug log of the main process (shellApi >= 4, absent in older shells). Recording is off by default. The web app
   * starts / stops it and picks the level (Help > Debug information); the setting is stored in
   * <userData>/logs/config.json and is only changed through `setLogging`.
   */
  readonly debug?: {
    shellLog(): Promise<ShellLogEntry[]>;
    /** Start (`recording: true`) or stop recording, and set the lowest level kept (error > warn > info > debug). */
    setLogging(cfg: { recording: boolean; level: "debug" | "info" | "warn" | "error" }): Promise<void>;
  };
}

/** IPC channel names (main <-> preload). */
export const IPC = {
  info: "pr:info",
  booted: "pr:booted",
  launchFiles: "pr:launch-files",
  event: "pr:event",
  webCheck: "pr:web-check",
  webSizes: "pr:web-sizes",
  webDownload: "pr:web-download",
  webCancel: "pr:web-cancel",
  webApply: "pr:web-apply",
  shellCheck: "pr:shell-check",
  shellDownload: "pr:shell-download",
  shellCancel: "pr:shell-cancel",
  shellApply: "pr:shell-apply",
  latexNote: "pr:latex-note",
  latexFind: "pr:latex-find",
  latexChoose: "pr:latex-choose",
  latexLoad: "pr:latex-load",
  latexWrite: "pr:latex-write",
  latexWriteComments: "pr:latex-write-comments",
  latexReadComments: "pr:latex-read-comments",
  aiSave: "pr:ai-save",
  aiRemove: "pr:ai-remove",
  aiKeyed: "pr:ai-keyed",
  aiRequest: "pr:ai-request",
  aiAbort: "pr:ai-abort",
  /** main -> preload: { id, event: AiHttpEvent } */
  aiEvent: "pr:ai-event",
  debugShellLog: "pr:debug-shell-log",
  debugSetLogging: "pr:debug-set-logging",
} as const;
