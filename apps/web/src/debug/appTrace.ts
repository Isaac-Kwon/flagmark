// App-level debug trace (debug level): subscribes once to app signals and logs their changes. Import for side effects.
import { effect } from "@preact/signals";
import { currentPage } from "../app/state";
import { levelEnabled, logEvent } from "./log";

// Only actual changes are logged (the signal is also re-set to equal values, e.g. when a document is reloaded).
let last = "";
effect(() => {
  const { page, source } = currentPage.value;
  const line = `page ${page} (source: ${source})`;
  if (line === last) return;
  last = line;
  if (levelEnabled("debug")) logEvent("debug", "app", line);
});
