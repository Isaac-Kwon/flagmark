// Browser PdfSource: <input type=file> picker; drag & drop and launchQueue feed fromFile().
import type { PdfHandle, PdfSource } from "./types";

export class BrowserPdfSource implements PdfSource {
  readonly kind = "browser-file";

  fromFile(file: File): PdfHandle {
    return { fileName: file.name, getBlob: async () => file, locator: undefined };
  }

  pick(): Promise<PdfHandle | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/pdf,.pdf";
      input.onchange = () => {
        const f = input.files?.[0];
        resolve(f ? this.fromFile(f) : null);
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  }
}
