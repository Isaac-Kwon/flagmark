import { render } from "preact";
import { App } from "./app/App";
import "./app/app.css";
import { initPwa } from "./pwa";
import { initSession } from "./session";

render(<App />, document.getElementById("app")!);
initSession();
initPwa();
