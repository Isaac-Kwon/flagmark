// Ed25519 public keys that may sign the web layer's release-manifest.json (spec §12.3, §12.4).
//
// Each entry is the base64 SubjectPublicKeyInfo (DER) printed by apps/electron/scripts/gen-web-signing-key.mjs.
// A manifest is accepted when its signature verifies with ANY key in this list, so a key rotation ships a shell
// that lists both the old and the new key for a transition period (procedure: apps/electron/README.md).
// Never put a private key in this file or anywhere in the repository; it lives only in the WEB_SIGNING_KEY
// GitHub Actions secret.
//
// TODO(release): no web-signing key exists yet. Run `node apps/electron/scripts/gen-web-signing-key.mjs`,
// store the private key as the WEB_SIGNING_KEY repository secret, and add the printed public key here.
// While this list is empty the shell refuses every downloaded web layer (fail closed) and keeps running the
// web layer embedded in the installer; the update modal says so.
export interface WebSigningKey {
  /** Free-form label, e.g. "2026-12" (shown in logs only). */
  id: string;
  /** base64 of the DER-encoded SPKI public key. */
  spki: string;
}

export const WEB_SIGNING_KEYS: readonly WebSigningKey[] = [];
