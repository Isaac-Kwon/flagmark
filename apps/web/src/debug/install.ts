// Imported first by main.tsx: starts the debug log capture before any other module is evaluated, and counts
// the app start (Help ▸ Debug information).
import { installLogCapture } from "./log";
import { recordUsage } from "./usage";

installLogCapture();
recordUsage("app.start");
