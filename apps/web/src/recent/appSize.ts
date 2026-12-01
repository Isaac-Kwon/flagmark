// "App size" for the recent-documents footer: files of the active web version (version records, §12.2).
// Reported separately from user data. Null when no version record exists (dev server, first load).
import { getMeta, getRecord } from "../pwa/appdb";
import { sumSizes } from "../pwa/manifest";

export async function appSizeBytes(): Promise<number | null> {
  try {
    const active = await getMeta<string>("active");
    if (!active) return null;
    const rec = await getRecord(active);
    return rec ? sumSizes(rec.files) : null;
  } catch {
    return null;
  }
}
