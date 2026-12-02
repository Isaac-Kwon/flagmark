// App-level debug trace (debug level): subscribes once to app signals and logs their changes. Import for side effects.
import { effect } from "@preact/signals";
import { currentPage } from "../app/state";
import { levelEnabled, logEvent } from "./log";

effect(() => {
  const { page, source } = currentPage.value;
  if (levelEnabled("debug")) logEvent("debug", "app", `page ${page} (source: ${source})`);
});
