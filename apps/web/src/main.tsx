import { render } from "preact";
import { App } from "./app/App";
import "./app/app.css";
import { initPwa } from "./pwa";

render(<App />, document.getElementById("app")!);
initPwa();
