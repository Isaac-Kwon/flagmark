// One-shot file chooser for menu commands (must be called synchronously inside the activating click / key event).
import { chooseFiles } from "../storage/fileInput";

export function pickFile(accept: string): Promise<File | null> {
  return chooseFiles({ accept }).then((files) => files[0] ?? null);
}
