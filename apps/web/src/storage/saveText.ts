// Save a text file: desktop app download dialog, File System Access picker, iOS share sheet, else a download.
import { isIOSLike } from "../notes/keys";
import { electronShell } from "../platform/electron";

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function download(name: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Save `text` as `name`. False = the user cancelled. Throws when writing the chosen file fails. */
export async function saveTextFile(name: string, text: string, mime: string, ext: string, description: string): Promise<boolean> {
  // Desktop app: a download opens the native Save dialog. (The page's save picker cannot write there, and falling
  // back to a download after it would show a second dialog.)
  if (electronShell) {
    download(name, text, mime);
    return true;
  }
  const w = window as any;
  if (typeof w.showSaveFilePicker === "function") {
    let handle: any;
    try {
      handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { [mime]: [ext] } }] });
    } catch (err) {
      if (isAbort(err)) return false;
      // The picker did not open (e.g. no user activation): download instead.
      download(name, text, mime);
      return true;
    }
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    return true;
  }
  if (isIOSLike() && typeof navigator.canShare === "function") {
    const file = new File([text], name, { type: mime });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return true;
      } catch (err) {
        if (isAbort(err)) return false;
      }
    }
  }
  download(name, text, mime);
  return true;
}
