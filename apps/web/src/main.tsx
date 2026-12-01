// Design tokens and base component styles first (docs/DESIGN.md); feature stylesheets imported later refine them.
import "./app/tokens.css";
import "./app/ui.css";
// UI styles (overleaf = the base above; macos / notion override tokens + shapes under <html data-style>).
import "./app/styles/macos.css";
import "./app/styles/notion.css";
// Applies the stored theme / accent / contrast / font scale to <html> before the first render (no flash).
import "./app/theme";
import { render } from "preact";
import { App } from "./app/App";
// Pretendard UI font, bundled (no external font requests, §7.2). Dynamic subsets load per unicode-range.
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./app/app.css";
import { initPwa } from "./pwa";
import { initSession } from "./session";

render(<App />, document.getElementById("app")!);
initSession();
initPwa();
