// Debug log capture first, so errors thrown while the other modules load are recorded (Help ▸ Debug information).
// (A side-effect import: imports are evaluated in order, while a call here would run after all of them.)
import "./debug/install";
// Design tokens and base component styles first (docs/DESIGN.md); feature stylesheets imported later refine them.
import "./app/tokens.css";
import "./app/ui.css";
// UI styles (professional = the base above; fancy / minimal override tokens + shapes under <html data-style>).
import "./app/styles/fancy.css";
import "./app/styles/minimal.css";
// Applies the stored theme / accent / contrast / font scale to <html> before the first render (no flash).
import "./app/theme";
import { render } from "preact";
import { App } from "./app/App";
// Pretendard UI font, bundled (no external font requests, §7.2). Dynamic subsets load per unicode-range.
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./app/app.css";
import { initPwa } from "./pwa";
import { initSession } from "./session";
// Ctrl/Cmd+= / - / 0 and View ▸ Interface size, in every window kind (the full-view window has no menubar).
import "./app/uiScaleKeys";
// Debug log: environment snapshot when recording (after the app modules: it reads settings and versions).
import "./debug/snapshot";
import "./debug/appTrace";

render(<App />, document.getElementById("app")!);
initSession();
initPwa();
