// Browser PdfSource: <input type=file> picker (File System Access picker in "path & notes only" mode on
// Chromium); drag & drop and launchQueue feed fromFile(). File handles are the persistable locators (§7.1).
import { settings } from "../settings/store";
import type { PdfHandle, PdfSource } from "./types";

type FsHandle = {
  kind: string;
  name: string;
  getFile(): Promise<File>;
  queryPermission?(d: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(d: { mode: "read" }): Promise<PermissionState>;
};

/** File System Access file handles exist (Chromium only; not Safari, Firefox or iOS). */
export function supportsFileHandles(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker === "function";
}

/** Handles obtained from a drop / launchQueue, looked up by fromFile(). */
const fileLocators = new WeakMap<File, unknown>();
export function attachLocator(file: File, handle: unknown): void {
  fileLocators.set(file, handle);
}

export class BrowserPdfSource implements PdfSource {
  readonly kind = "browser-file";

  get canPersistLocation(): boolean {
    return supportsFileHandles();
  }

  fromFile(file: File): PdfHandle {
    return { fileName: file.name, getBlob: async () => file, locator: fileLocators.get(file) };
  }

  async fromLocator(locator: unknown): Promise<PdfHandle | null> {
    const h = locator as FsHandle | null;
    if (!h || typeof h.getFile !== "function") return null;
    try {
      let perm = (await h.queryPermission?.({ mode: "read" })) ?? "granted";
      if (perm !== "granted") perm = (await h.requestPermission?.({ mode: "read" })) ?? "denied";
      if (perm !== "granted") return null;
      const file = await h.getFile();
      return { fileName: file.name, getBlob: async () => file, locator: h };
    } catch {
      return null; // file moved or deleted
    }
  }

  pick(): Promise<PdfHandle | null> {
    return this.pickMany().then((l) => l[0] ?? null);
  }

  pickMany(): Promise<PdfHandle[]> {
    if (settings.peek().pdfStorage === "handle" && supportsFileHandles()) return this.pickWithHandle();
    return this.pickWithInput();
  }

  private async pickWithHandle(): Promise<PdfHandle[]> {
    try {
      const hs = await (window as unknown as { showOpenFilePicker(o: unknown): Promise<FsHandle[]> }).showOpenFilePicker({
        types: [
          { description: "PDF / SyncTeX", accept: { "application/pdf": [".pdf"], "application/gzip": [".gz"], "application/octet-stream": [".synctex"] } },
        ],
        multiple: true,
      });
      return Promise.all(hs.map(async (h) => ({ fileName: h.name, getBlob: () => h.getFile(), locator: h }) as PdfHandle));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return [];
      return this.pickWithInput(); // picker failed: fall back to the plain input
    }
  }

  private pickWithInput(): Promise<PdfHandle[]> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = "application/pdf,.pdf,.gz,.synctex";
      input.onchange = () => resolve([...(input.files ?? [])].map((f) => this.fromFile(f)));
      input.oncancel = () => resolve([]);
      input.click();
    });
  }
}
