/**
 * The window of the application, moved by its band.
 *
 * The shell draws no title bar of its own: the page paints the band under the buttons of the
 * window (mac.css), so a pointer that goes down there must move the window, and a double click
 * there must zoom it, as on the title bar of any application of the system. The page asks the
 * shell through the bridge ThinnyTT already uses (api.ts, openExternalUrl); in a plain browser
 * nothing happens. A control keeps its click: a pointer that goes down on a button, a field, a
 * tab or a link never moves the window.
 */

type WindowBridge = { postMessage: (message: unknown) => void };

function windowBridge(): WindowBridge | undefined {
  const host = window as unknown as {
    webkit?: { messageHandlers?: { thinnyNative?: WindowBridge } };
  };
  return host.webkit?.messageHandlers?.thinnyNative;
}

/** What answers a click of its own inside the band. */
const CONTROL =
  "button, a[href], input, select, textarea, label, summary, [role='button'], [role='tab'], " +
  "[role='option'], [role='menuitem'], [contenteditable='true']";

/** The height of the band, read on the token of the page (--h-window, 66px). */
function bandHeight(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--h-window");
  const pixels = Number.parseFloat(value);
  return Number.isFinite(pixels) ? pixels : 0;
}

export function installMacWindow(target: Document = document): void {
  target.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest(CONTROL)) return;
    if (event.clientY >= bandHeight()) return;
    windowBridge()?.postMessage({ action: event.detail === 2 ? "windowZoom" : "windowDrag" });
  });
}
