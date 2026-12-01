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
