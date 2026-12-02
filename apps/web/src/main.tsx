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

render(<App />, document.getElementById("app")!);
initSession();
initPwa();
