import React from "react";
import { createRoot } from "react-dom/client";
import "./console.css";
import "./session-page.css";
// After session-page.css: the page of a scheduled task borrows the column of a report.
import "./routine-page.css";
import "./project-tabs.css";
// After console.css: a theme block has the same weight as the :root it overrides.
import "./themes.css";
// After console.css too: the column of the settings turns the rules of its former row of tabs.
import "./settings-nav.css";
// After console.css too: the rows of ArtCraft on the page Plugins, their state and their switch of the sessions.
import "./artcraft.css";
// The console of a phone: its rules live under .phone-shell and inside a media query of their own.
import "./phone.css";
// After every other sheet: the application of the Mac turns the whole console towards the grammar of a window of the system.
import "./mac.css";
import { App } from "./App";
import { installActiveSlide } from "./elementMotion";
import { installMacWindow } from "./macWindow";
import { installSystemAppearanceBridge } from "./theme";

// The shell of the app tells the page when the appearance of the Mac changes.
installSystemAppearanceBridge();
// The band at the top of the page moves the window, and a double click there zooms it.
installMacWindow(document);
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
