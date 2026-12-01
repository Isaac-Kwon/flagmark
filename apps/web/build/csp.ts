// Content-Security-Policy of the app (spec §7.2), defined in exactly one place:
// - the web build injects it as <meta http-equiv="Content-Security-Policy"> (GitHub Pages cannot set headers);
// - the Electron shell (apps/electron/src/protocol.ts) sends the same string as a response header (§12.4).
// Dependency-free so both bundlers can import it.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "img-src 'self' blob: data:",
  "font-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  // https: for #pdf= links and AI providers; plain http only to local AI servers on this machine (docs/LLM.md A.3).
  "connect-src 'self' https: blob: data: http://localhost:* http://127.0.0.1:*",
  // GitHub star button in the About dialog (an iframe from ghbtns.com, loaded only while About is open).
  "frame-src https://ghbtns.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");
