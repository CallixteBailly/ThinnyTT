import { useEffect, useState } from "react";

/**
 * The switch of the phone layout.
 *
 * One answer for the whole console: a window under 640 px carries the shell of the phone, the
 * windows of the Mac keep the shells they already have. The question is asked to the media query
 * the browser owns, so the switch follows the owner turning the phone or resizing the window,
 * and it answers false where matchMedia does not exist: a test that mounts the console without a
 * DOM, and a server that draws its first paint.
 */

/** The widest window that still carries the phone shell: under it, never at it. */
export const PHONE_LAYOUT_MAX_WIDTH = 640;

/** The query the switch reads: one pixel under the limit. */
export const PHONE_LAYOUT_QUERY = `(max-width: ${PHONE_LAYOUT_MAX_WIDTH - 1}px)`;

/** The answer, read once: false where there is no window or no matchMedia. */
function readPhoneLayout(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(PHONE_LAYOUT_QUERY).matches;
}

/** True while the window is narrow enough for the shell of the phone; it follows the width. */
export function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(readPhoneLayout);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(PHONE_LAYOUT_QUERY);
    const onChange = (event: MediaQueryListEvent) => setPhone(event.matches);
    setPhone(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return phone;
}
