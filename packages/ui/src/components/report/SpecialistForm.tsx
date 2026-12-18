import React, { useState } from "react";
import type { SpecialistAgent } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { IconClose } from "../Icons";

export interface SpecialistInput {
  name: string;
  domain: string;
  mission: string;
  instructions: string;
  triggers: string[];
  skills: string[];
}

/**
 * The chips of one line: split on commas alone, each piece trimmed, the empty ones left out,
 * without doubles. A phrase with spaces stays whole: the daemon routes an order on one hit of
 * a phrase, while lone words would each need their own hit.
 */
export function chipsOfLine(text: string): string[] {
  const chips: string[] = [];
  for (const piece of text.split(",")) {
    const chip = piece.trim();
    if (chip && !chips.includes(chip)) chips.push(chip);
  }
  return chips;
}

/** A line of chips: typed, added with Enter or a comma, removed by a click on its cross. */
const Chips: React.FC<{ label: string; items: string[]; placeholder: string; onChange: (items: string[]) => void }> = ({
  label,
  items,
  placeholder,
  onChange,
}) => {
  const t = useT();
  const [text, setText] = useState("");
  const add = () => {
    const added = chipsOfLine(text).filter((chip) => !items.includes(chip));
    if (added.length > 0) onChange([...items, ...added]);
    setText("");
  };
  return (
    <div className="skse-row">
      <span className="skse-state">{label}</span>
      <div className="chips">
        {items.map((item) => {
          const remove = `${t("specialistRemoveChip")} ${item}`;
          return (
            <span key={item} className="skill-chip">
              <span className="skill-chip-name">{item}</span>
              <button type="button" className="skill-chip-x" aria-label={remove} title={remove} onClick={() => onChange(items.filter((kept) => kept !== item))}>
                <IconClose size={10} />
              </button>
            </span>
          );
        })}
        <input
          className="chip-input"
          value={text}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
};

export interface SpecialistFormProps {
  /** The specialist changed. Absent: a new one. */
  specialist?: SpecialistAgent;
  /** True while the caller writes the save: the submit waits, so a double Enter writes one specialist, not two. */
  saving?: boolean;
  onSave: (input: SpecialistInput) => void;
  onCancel: () => void;
}

/** What a specialist is: written by hand, new or changed. The tier and the model stay as they are. */
export const SpecialistForm: React.FC<SpecialistFormProps> = ({ specialist, saving = false, onSave, onCancel }) => {
  const t = useT();
  const [name, setName] = useState(specialist?.name ?? "");
  const [domain, setDomain] = useState(specialist?.domain ?? "");
  const [mission, setMission] = useState(specialist?.mission ?? "");
  const [instructions, setInstructions] = useState(specialist?.instructions ?? "");
  const [triggers, setTriggers] = useState<string[]>(specialist?.triggers ?? []);
  const [skills, setSkills] = useState<string[]>(specialist?.skills ?? []);
  const valid = name.trim().length > 0 && triggers.length > 0;

  return (
    <form
      className="kedit"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSave({ name: name.trim(), domain: domain.trim(), mission, instructions, triggers, skills });
      }}
    >
      <label className="brs-field">
        <span>{t("specialistName")}</span>
        <input className="field" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("specialistDomain")}</span>
        <input className="field" value={domain} onChange={(event) => setDomain(event.target.value)} />
        <span className="brs-hint">{t("specialistDomainHint")}</span>
      </label>
      <label className="brs-field is-wide">
        <span>{t("specialistMission")}</span>
        <textarea className="field" value={mission} rows={2} maxLength={2000} onChange={(event) => setMission(event.target.value)} />
      </label>
      <label className="brs-field is-wide">
        <span>{t("specialistInstructions")}</span>
        <textarea className="field" value={instructions} rows={4} maxLength={8000} onChange={(event) => setInstructions(event.target.value)} />
      </label>
      <div className="is-wide">
        <Chips label={t("specialistTriggers")} items={triggers} placeholder={t("specialistTriggerPlaceholder")} onChange={setTriggers} />
      </div>
      <div className="is-wide">
        <Chips label={t("specialistSkills")} items={skills} placeholder={t("specialistSkillsPlaceholder")} onChange={setSkills} />
      </div>
      {triggers.length === 0 ? <span className="brs-hint is-wide">{t("specialistTriggerNeeded")}</span> : null}
      <div className="kcard-actions">
        <button type="submit" className="btn btn-sm btn-go" disabled={!valid || saving}>
          {specialist ? t("actionSave") : t("specialistCreate")}
        </button>
        <button type="button" className="mini-btn" onClick={onCancel}>
          {t("actionCancel")}
        </button>
      </div>
    </form>
  );
};
