import React, { useEffect, useRef, useState } from "react";
import { IconCheck, IconCopy } from "../Icons";
import { useT, type TKey } from "../../i18n";
import { copyText } from "../../api";

const COPY_RESET_MS = 1600;

interface CopyButtonProps {
  /** Text placed on the clipboard. */
  text: string;
  /** Name of the action, shown as the tooltip and to screen readers. */
  label?: TKey;
  /** Also writes the action next to its icon. */
  showLabel?: boolean;
  className?: string;
}

/**
 * Quiet icon action of a message. It is always visible at rest: the icon sits in the muted
 * text colour and only brightens on hover.
 */
export const CopyButton: React.FC<CopyButtonProps> = ({ text, label = "copy", showLabel = false, className }) => {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    []
  );

  const caption = copied ? t("copied") : t(label);

  const copy = async () => {
    if (!(await copyText(text))) return;
    setCopied(true);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), COPY_RESET_MS);
  };

  return (
    <button
      type="button"
      className={`icon-btn${showLabel ? " has-label" : ""}${copied ? " is-done" : ""}${className ? ` ${className}` : ""}`}
      title={caption}
      aria-label={caption}
      onClick={() => void copy()}
    >
      {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      {showLabel && <span>{caption}</span>}
    </button>
  );
};
