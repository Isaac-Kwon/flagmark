// Key detection helpers (§6). DOM-free so they can be unit tested.
export interface KeyLike {
  key: string;
  code: string;
  altKey: boolean;
  shiftKey?: boolean;
}

function codeToName(code: string): string {
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1].toLowerCase();
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  if (code === "Slash") return "/";
  return code;
}

/**
 * Normalized key name. `event.key` first (layout independent); falls back to `event.code` when
 * key is "Process"/"Unidentified" or a non-Latin character (IME), and always for Alt combos
 * (macOS Option produces special characters).
 */
export function keyName(e: KeyLike): string {
  if (e.altKey) return codeToName(e.code);
  const k = e.key;
  if (k === "Process" || k === "Unidentified" || k === "Dead") return codeToName(e.code);
  if (k.length === 1) {
    if (/^[ -ɏ]$/.test(k)) return k.toLowerCase();
    return codeToName(e.code);
  }
  return k;
}

/** True for the "?" key (including layouts where it is Shift+Slash). */
export function isQuestionMark(e: KeyLike): boolean {
  if (e.altKey) return false;
  const n = keyName(e);
  return n === "?" || (n === "/" && !!e.shiftKey);
}

export function isMacPlatform(platform: string): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

/** Navigator platform string, preferring userAgentData. */
export function currentPlatform(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return nav.userAgentData?.platform || navigator.platform || "";
}

export function isMac(): boolean {
  return isMacPlatform(currentPlatform());
}

export function isIOSLike(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
