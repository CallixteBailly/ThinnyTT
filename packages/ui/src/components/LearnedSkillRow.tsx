import { useState, type ReactNode } from "react";
import type { LearnedSkill } from "@thinnytt/shared";
import type { UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { IconEdit, IconRotate } from "./NodIcons";

export function LearnedSkillRow({ skill, lang, busy, onEdit, onRollback, onDelete, onPromote, children }: {
  skill: LearnedSkill;
  lang: UiLang;
  busy: boolean;
  onEdit: () => void;
  onRollback: (version: number) => void;
  onDelete: () => void;
  onPromote: () => Promise<{ path: string }>;
  children: ReactNode;
}) {
  const [promotion, setPromotion] = useState<{ path: string } | "working" | "failed" | null>(null);
  const promote = async () => {
    setPromotion("working");
    try {
      setPromotion(await onPromote());
    } catch {
      setPromotion("failed");
    }
  };
  const lastVersion = skill.history.at(-1)?.version;
  return (
    <li className="nod-item-card nod-skill-card">
      <div className="nod-skill-top">
        <div>
          <b>{skill.name}</b>
          <span className="nod-chip">{ntr(lang, "skillsVersion", { v: skill.version })}</span>
          {skill.stale && <span className="nod-chip t-waiting">{ntr(lang, "skillsStale")}</span>}
        </div>
        <div className="nod-item-actions">
          <button type="button" className="mini-btn" onClick={onEdit}>
            <IconEdit size={14} />
            <span>{ntr(lang, "memoryEditBtn")}</span>
          </button>
          {lastVersion !== undefined && <button type="button" className="mini-btn" disabled={busy} onClick={() => onRollback(lastVersion)}>
            <IconRotate size={14} />
            <span>{ntr(lang, "skillsRollback", { v: lastVersion })}</span>
          </button>}
          <button type="button" className="mini-btn" disabled={busy || promotion === "working"} onClick={() => void promote()}>
            {ntr(lang, "memoryPromoteSkill")}
          </button>
          <button type="button" className="mini-btn" disabled={busy} onClick={onDelete}>
            {ntr(lang, "memoryDeleteBtn")}
          </button>
        </div>
      </div>
      {children}
      {promotion === "failed" && <p className="field-hint t-error" role="alert">{ntr(lang, "memoryPromoteFailed")}</p>}
      {promotion && typeof promotion === "object" && <p className="field-hint" role="status">
        {ntr(lang, "memoryPromoted")} <code className="is-code">{promotion.path}</code>
      </p>}
    </li>
  );
}
