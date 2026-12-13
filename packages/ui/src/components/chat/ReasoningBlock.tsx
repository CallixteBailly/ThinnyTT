import React, { useEffect, useRef, useState } from "react";
import { IconChevron, IconReasoning } from "../Icons";
import { useLang, useT } from "../../i18n";
import { formatDuration } from "./transcript";

interface ReasoningBlockProps {
  text: string;
  /** True while the reasoning is still arriving: the block stays open and follows its newest lines. */
  live?: boolean;
  /** Measured length of the block once complete. */
  durationMs?: number | null;
}

const LIVE_TICK_MS = 500;

/**
 * Model reasoning on one quiet line: open while it streams, folded once complete so the answer
 * stays in view, with the time it took when that is known.
 */
export const ReasoningBlock: React.FC<ReasoningBlockProps> = ({ text, live = false, durationMs = null }) => {
  const t = useT();
  const lang = useLang();
  const body = text.trim();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const liveStartRef = useRef<number>(Date.now());
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!live) return;
    liveStartRef.current = Date.now();
    setElapsedMs(0);
    const timer = setInterval(() => setElapsedMs(Date.now() - liveStartRef.current), LIVE_TICK_MS);
    return () => clearInterval(timer);
  }, [live]);

  useEffect(() => {
    if (!live) return;
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [live, body]);

  if (!body && !live) return null;
  const shownMs = live ? elapsedMs : durationMs;

  return (
    <details className={`reasoning ${live ? "is-live" : ""}`} open={live ? true : undefined}>
      <summary className="reasoning-summary">
        <span className="reasoning-glyph" aria-hidden="true">
          <IconReasoning size={14} />
        </span>
        <span className="reasoning-label">{live ? t("thinkingLive") : t("thinkingDone")}</span>
        {typeof shownMs === "number" && shownMs > 0 && (
          <span className="reasoning-duration">{formatDuration(shownMs, lang, t)}</span>
        )}
        <IconChevron size={12} className="disclosure-chevron" />
      </summary>
      <div ref={bodyRef} className="reasoning-body">
        {body}
      </div>
    </details>
  );
};
