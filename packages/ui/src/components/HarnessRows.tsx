import React from "react";
import type { HarnessItem } from "@thinnytt/shared";
import { useT } from "../i18n";
import { HARNESS_KIND_KEYS, HARNESS_TOOL_LABELS, harnessCanRead } from "../harness";

/**
 * The rows of the inventory: one line by item, and Lire on the ones the daemon serves as a
 * file. The page Inventaire and the section Outils du dossier of a project draw the same, so
 * the markup lives here alone. `max`, given by the page, caps the rows; the rest is counted in
 * one line under them.
 */
export const HarnessRows: React.FC<{
  items: readonly HarnessItem[];
  max?: number;
  onRead: (path: string) => void;
}> = ({ items, max, onRead }) => {
  const t = useT();
  const shown = max === undefined ? items : items.slice(0, max);
  const more = max === undefined ? 0 : items.length - shown.length;
  return (
    <ul className="harness-list">
      {shown.map((item, index) => (
        // The rank of the item is part of the key: two hooks of one settings file may share a kind and a name.
        <li key={`${item.kind}:${item.path || item.name}:${index}`} className="harness-row">
          <span className="harness-kind">{t(HARNESS_KIND_KEYS[item.kind])}</span>
          {/* The name of a hook is an event or a command: it reads as what is typed. */}
          <span className={`harness-name${item.kind === "hook" ? " is-code" : ""}`}>{item.name}</span>
          <span className="harness-tools">
            {item.tools.map((tool) => HARNESS_TOOL_LABELS[tool]).join(" · ")}
          </span>
          <span className={`harness-desc${item.kind === "hook" ? " is-code" : ""}`} title={item.description}>
            {item.description}
          </span>
          {harnessCanRead(item) && (
            <button type="button" className="mini-btn" onClick={() => onRead(item.path)}>
              {t("inventoryRead")}
            </button>
          )}
        </li>
      ))}
      {more > 0 && <li className="harness-more">{t("inventoryMore", { count: more })}</li>}
    </ul>
  );
};
