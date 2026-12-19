import React from "react";
import { createRoot } from "react-dom/client";
import "./console.css";
import "./session-page.css";
import "./project-tabs.css";
// After console.css: a theme block has the same weight as the :root it overrides.
import "./themes.css";
// After console.css too: the column of the settings turns the rules of its former row of tabs.
import "./settings-nav.css";
import { App } from "./App";
import { installActiveSlide } from "./elementMotion";
import { installSystemAppearanceBridge } from "./theme";

// The shell of the app tells the page when the appearance of the Mac changes.
installSystemAppearanceBridge();
// The active choice of a segment or of a row of tabs glides to the next one.
installActiveSlide(document);

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
