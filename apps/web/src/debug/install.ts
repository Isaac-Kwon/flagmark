// Imported first by main.tsx: starts the debug log capture before any other module is evaluated, and counts
// the app start (Help ▸ Debug information). Logging itself is off until the user starts recording (log.ts).
import { effect } from "@preact/signals";
import { electronShell } from "../platform/electron";
import { installLogCapture, logConfig } from "./log";
import { recordUsage } from "./usage";
import { installTrace } from "./trace";

installLogCapture();
installTrace();
recordUsage("app.start");

// Desktop app: the page owns the setting; the shell's main-process log follows it (stored there too, so it
// applies from the next launch before any window loads). Sent on every change and once per page load.
const shellDebug = electronShell?.debug;
if (shellDebug?.setLogging) {
  effect(() => {
    const { recording, level } = logConfig.value;
    void shellDebug.setLogging({ recording, level }).catch(() => {
      /* older shell or IPC failure: the shell keeps its own setting */
    });
  });
}
