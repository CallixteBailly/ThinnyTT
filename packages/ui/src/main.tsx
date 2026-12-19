import React from "react";
import { createRoot } from "react-dom/client";
import "./console.css";
import "./session-page.css";
import "./project-tabs.css";
// After console.css: a theme block has the same weight as the :root it overrides.
import "./themes.css";
import { App } from "./App";
import { installSystemAppearanceBridge } from "./theme";

// The shell of the app tells the page when the appearance of the Mac changes.
installSystemAppearanceBridge();

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
