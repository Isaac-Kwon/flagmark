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
} as const;
