// Line number overlay default by device class (§2.3): off on phone, on elsewhere, until the user chooses.
import { effect } from "@preact/signals";
import { lineOverlayEnabled } from "../pdf/viewer";
import { isPhone } from "./device";

let userChose = false;
let applying = false;
let first = true;

effect(() => {
  const phone = isPhone.value;
  if (userChose) return;
  applying = true;
  lineOverlayEnabled.value = !phone;
  applying = false;
});

// Any change we did not make ourselves is the user's choice (toolbar toggle); stop following the device class.
lineOverlayEnabled.subscribe(() => {
  if (first) return void (first = false);
  if (!applying) userChose = true;
});
