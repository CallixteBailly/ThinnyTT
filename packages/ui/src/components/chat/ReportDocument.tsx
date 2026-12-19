import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { openExternalUrl } from "../../api";
import { useLang } from "../../i18n";
import { consoleThemeVersion, subscribeConsoleTheme } from "../../theme";
import { buildReportDocument, readConsoleTokens } from "./report-document";

interface ReportDocumentProps {
  /** The page, already rebuilt from the allowlist of a report. */
  html: string;
  /** The accessible name of the frame. */
  title: string;
}

/** The document of the page, built where the colours of the console can be read. */
function documentOf(html: string, lang: string): string | null {
  if (typeof document === "undefined") return null;
  return buildReportDocument(html, readConsoleTokens(getComputedStyle(document.documentElement)), lang);
}

/**
 * The page of a report, drawn in a frame of its own. The frame lets nothing run and nothing load:
 * its document carries a policy of its own, and `sandbox` keeps the scripts out on top of it. The
 * frame takes the height of its content, so the page reads in the scroll of its tab, and a link
 * of the report opens in the default browser, like every link of the console.
 *
 * The listener of the load comes from React, so it stands before the first document arrives and
 * always reads the document the frame holds now.
 */
export const ReportDocument: React.FC<ReportDocumentProps> = ({ html, title }) => {
  const lang = useLang();
  // The page carries the tokens of the theme it was built with: another theme builds it again.
  const theme = useSyncExternalStore(subscribeConsoleTheme, consoleThemeVersion, consoleThemeVersion);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const watcher = useRef<{ observer: ResizeObserver | null; release: (() => void) | null }>({
    observer: null,
    release: null,
  });
  // Built at once in the browser: the page reaches the frame with its first paint.
  const [drawn, setDrawn] = useState(() => ({ html, lang, theme, source: documentOf(html, lang) }));
  const [height, setHeight] = useState(0);

  // Another page is built during the render that shows it, so the frame never commits a frame
  // with the page of before. Its height holds until the new document is measured: nothing collapses.
  const source =
    drawn.html === html && drawn.lang === lang && drawn.theme === theme ? drawn.source : documentOf(html, lang);
  if (source !== drawn.source) setDrawn({ html, lang, theme, source });

  // The last document of the frame, when it is one of ours: an empty frame loads about:blank first.
  const loaded = (): { doc: Document; win: Window } | null => {
    const frame = frameRef.current;
    const doc = frame?.contentDocument ?? null;
    const win = frame?.contentWindow ?? null;
    if (!doc || !win || doc.URL === "about:blank") return null;
    return { doc, win };
  };

  const onLoad = () => {
    const previous = watcher.current;
    previous.observer?.disconnect();
    previous.release?.();
    previous.observer = null;
    previous.release = null;

    const current = loaded();
    if (!current) return;
    const { doc, win } = current;

    const measure = () => {
      const body = doc.body;
      if (!body) return;
      // The body is a flow root, so the margins of the page stay inside its box: its height is the
      // height of the page, and it shrinks again when a disclosure closes.
      setHeight(Math.ceil(body.getBoundingClientRect().height));
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      const link = target && "closest" in target ? (target as Element).closest("a[href]") : null;
      if (!link) return;
      // The console must never navigate away: links open in the default browser, and a link the
      // browser cannot take goes nowhere at all.
      event.preventDefault();
      const href = link.getAttribute("href") ?? "";
      if (href) openExternalUrl(href);
    };

    // The menu of a link and a link dragged out of its frame would both skip the click: neither
    // starts inside the page.
    const onDragStart = (event: Event) => event.preventDefault();
    const onContextMenu = (event: Event) => event.preventDefault();

    doc.addEventListener("click", onClick);
    doc.addEventListener("dragstart", onDragStart);
    doc.addEventListener("contextmenu", onContextMenu);
    previous.release = () => {
      doc.removeEventListener("click", onClick);
      doc.removeEventListener("dragstart", onDragStart);
      doc.removeEventListener("contextmenu", onContextMenu);
    };
    measure();
    // The observer comes from the frame itself: it watches an element of its own document.
    const FrameResizeObserver = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (FrameResizeObserver) {
      const observer = new FrameResizeObserver(measure);
      observer.observe(doc.body);
      previous.observer = observer;
    }
  };

  useEffect(
    () => () => {
      const held = watcher.current;
      held.observer?.disconnect();
      held.release?.();
      held.observer = null;
      held.release = null;
    },
    []
  );

  return (
    <iframe
      ref={frameRef}
      className="report-frame"
      title={title}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={source ?? undefined}
      onLoad={onLoad}
      style={height > 0 ? { height: `${height}px` } : undefined}
    />
  );
};
