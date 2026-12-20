import { initScotopicToggle, initClearDataButton } from "./app.js";

if (typeof document !== "undefined") {
  initScotopicToggle(document, window);
  initClearDataButton(document, window);
}
