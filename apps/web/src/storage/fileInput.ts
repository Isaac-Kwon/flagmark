// File chooser through a plain <input type=file> (must be called synchronously inside the activating click / key).
//
// The input is kept in the document and referenced until it settles: iOS Safari can garbage-collect a detached
// file input while the Files picker is open, and its `change` then never fires, so the chosen file silently does
// not open. Reported on iPhone when a PDF was already open (more memory pressure, so a collection during the
// picker is likelier).

/** The input of the chooser that is open now. */
let pending: HTMLInputElement | null = null;

/** Resolves with the chosen files, or [] on cancel. */
export function chooseFiles(opts: { accept: string; multiple?: boolean }): Promise<File[]> {
  // A chooser that never reported back (no `cancel` event in older browsers) leaves its input behind: drop it.
  pending?.remove();
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = opts.accept;
    input.multiple = !!opts.multiple;
    input.style.display = "none";
    input.setAttribute("aria-hidden", "true");
    document.body.append(input);
    pending = input;
    const settle = (files: File[]) => {
      input.remove();
      if (pending === input) pending = null;
      resolve(files);
    };
    input.onchange = () => settle([...(input.files ?? [])]);
    input.oncancel = () => settle([]);
    input.click();
  });
}
