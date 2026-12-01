// Generates an ed25519 key pair for signing the web layer's release-manifest.json (spec §12.3, §12.4).
//
//   node apps/electron/scripts/gen-web-signing-key.mjs [label]
//
// Prints (does NOT write any file):
//   - the PRIVATE key (base64 PKCS#8 DER): store it as the GitHub Actions secret WEB_SIGNING_KEY
//     (Settings -> Secrets and variables -> Actions). apps/web/build/release-plugin.ts signs with it.
//     Never commit it, paste it into an issue, or keep it in a file inside the repository.
//   - the PUBLIC key (base64 SPKI DER): add it to WEB_SIGNING_KEYS in apps/electron/src/keys.ts and release a
//     shell. Rotation procedure: apps/electron/README.md.
import { generateKeyPairSync } from "node:crypto";

const label = process.argv[2] ?? new Date().toISOString().slice(0, 7);
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");

process.stdout.write(
  [
    "# PRIVATE key -> GitHub secret WEB_SIGNING_KEY (keep secret, never commit):",
    priv,
    "",
    "# PUBLIC key -> apps/electron/src/keys.ts, WEB_SIGNING_KEYS:",
    `  { id: ${JSON.stringify(label)}, spki: ${JSON.stringify(pub)} },`,
    "",
  ].join("\n"),
);
