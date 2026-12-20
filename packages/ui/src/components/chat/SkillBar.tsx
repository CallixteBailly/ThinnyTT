import React, { useEffect, useMemo, useRef, useState } from "react";
import type { BaseSkill } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { capSkills, skillsForDraft } from "../../skillTools";
import { looksLikeCommand } from "./commands";
import { IconClose, IconPlus } from "../Icons";

export interface SkillBarProps {
  /** The text being typed in the composer. */
  draft: string;
  /** Skills of the base pinned on the session. */
  pinned: readonly string[];
  /** The single skills of the project of the session: they go with every order, and are not released here. */
  fromProject?: readonly string[];
  /** The whole base. Nothing is shown while it is empty. */
  base: readonly BaseSkill[];
  /** True while the daemon calls by itself the skills that answer an order. */
  auto: boolean;
  /** Asks the daemon which skills an order calls for. */
  onMatch: (order: string) => Promise<BaseSkill[]>;
  /** Asks the daemon which skills a search matches, French mapped onto the English base. */
  onSearch: (query: string) => Promise<BaseSkill[]>;
  onPin: (name: string) => void | Promise<void>;
  onUnpin: (name: string) => void | Promise<void>;
  /** Tells what was set aside for the order being typed, so the send can pass it on. */
  onSkippedChange: (names: string[]) => void;
  /** Gives the focus back to the order field, after a chip or the picker closed by itself. */
  returnFocus: () => void;
}

const MATCH_DEBOUNCE_MS = 200;
const PICKER_RESULTS = 40;

/**
 * The skills the next order will be briefed with: those pinned on the session, then those the
 * draft calls for. Each one can be released before sending; a skill can be pinned from here.
 */
export const SkillBar: React.FC<SkillBarProps> = ({
  draft,
  pinned,
  fromProject = [],
  base,
  auto,
  onMatch,
  onSearch,
  onPin,
  onUnpin,
  onSkippedChange,
  returnFocus,
}) => {
  const t = useT();
  const [suggested, setSuggested] = useState<BaseSkill[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [results, setResults] = useState<BaseSkill[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pickerInput = useRef<HTMLInputElement | null>(null);
  // The callbacks are read through refs: a parent re-rendering must not restart the search.
  const onMatchRef = useRef(onMatch);
  onMatchRef.current = onMatch;
  const onSkippedRef = useRef(onSkippedChange);
  onSkippedRef.current = onSkippedChange;

  // The draft decides what is called: a command calls nothing. A skill set aside stays aside
  // while the order is reworded; an empty field starts over.
  useEffect(() => {
    if (!draft.trim()) setSkipped([]);
    const text = draft.trim();
    if (!auto || !text || looksLikeCommand(text)) {
      setSuggested([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      onMatchRef.current(text)
        .then((skills) => {
          if (active) setSuggested(skills);
        })
        .catch(() => {
          if (active) setSuggested([]);
        });
    }, MATCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [draft, auto]);

  useEffect(() => {
    onSkippedRef.current(skipped);
  }, [skipped]);

  // The picker searches the base through the daemon, so a French word finds an English skill.
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;
  useEffect(() => {
    if (!pickerOpen) return;
    let active = true;
    const text = query.trim();
    if (!text) {
      setResults([...base]);
      return;
    }
    const timer = setTimeout(() => {
      onSearchRef.current(text).then(
        (skills) => {
          if (active) setResults(skills);
        },
        () => {
          if (active) setResults([]);
        }
      );
    }, MATCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, pickerOpen, base]);

  useEffect(() => {
    if (pickerOpen) pickerInput.current?.focus();
  }, [pickerOpen]);

  // A skill of the project is attached like a pinned one: it only is not released from here.
  const attached = useMemo(
    () => skillsForDraft({ pinned: [...pinned, ...fromProject], suggested, skipped, base, auto }),
    [pinned, fromProject, suggested, skipped, base, auto]
  );
  // Set aside, but still called for by the draft: shown struck through, so it can be restored.
  const setAside = useMemo(
    () => suggested.filter((skill) => skipped.includes(skill.name)),
    [suggested, skipped]
  );
  const { shown, hidden } = capSkills(results, PICKER_RESULTS);

  if (base.length === 0) return null;

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : t("skillPinFailed"));

  // A suggested skill is set aside for this order; a pinned one is released from the session.
  const release = async (skill: BaseSkill) => {
    if (!pinned.includes(skill.name)) {
      setSkipped((current) => (current.includes(skill.name) ? current : [...current, skill.name]));
      returnFocus();
      return;
    }
    try {
      await onUnpin(skill.name);
      setError("");
      returnFocus();
    } catch (err) {
      fail(err);
    }
  };

  const restore = (skill: BaseSkill) => {
    setSkipped((current) => current.filter((name) => name !== skill.name));
    returnFocus();
  };

  const closePicker = () => {
    setPickerOpen(false);
    returnFocus();
  };

  const pin = async (name: string) => {
    setBusy(true);
    try {
      await onPin(name);
      setError("");
      setPickerOpen(false);
      setQuery("");
      returnFocus();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="skillbar">
      <div className="skillbar-row">
        <span className="skillbar-label">{t("skillBarLabel")}</span>
        <div className="skillbar-chips" role="list" aria-label={t("skillBarLabel")}>
          {attached.map((skill) => {
            const isPinned = pinned.includes(skill.name);
            // A skill of the project is not released from here: it has no button, and says where it is set.
            if (!isPinned && fromProject.includes(skill.name)) {
              return (
                <span
                  key={skill.name}
                  role="listitem"
                  className="skill-chip is-pinned"
                  title={[t("skillProjectTitle"), skill.source].filter(Boolean).join(" · ")}
                >
                  <span className="skill-chip-name">{skill.name}</span>
                </span>
              );
            }
            const action = isPinned ? t("skillUnpin", { name: skill.name }) : t("skillSkipAuto", { name: skill.name });
            // The tooltip says where the skill comes from, and the tools it drives that are missing here.
            const missing = skill.needs ? t("skillSourceMissing", { tools: skill.needs.join(", ") }) : null;
            return (
              <span
                key={skill.name}
                role="listitem"
                className={`skill-chip ${isPinned ? "is-pinned" : "is-auto"}${missing ? " is-missing" : ""}`}
                title={[isPinned ? t("skillPinnedTitle") : t("skillAutoTitle"), skill.source, missing].filter(Boolean).join(" · ")}
              >
                <span className="skill-chip-name">{skill.name}</span>
                {missing && <span className="skill-chip-flag">{t("skillMissingShort")}</span>}
                <button
                  type="button"
                  className="skill-chip-x"
                  aria-label={action}
                  title={action}
                  // The press is handled, not the focus: the order field keeps its caret.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void release(skill)}
                >
                  <IconClose size={12} />
                </button>
              </span>
            );
          })}
          {setAside.map((skill) => {
            const action = t("skillRestoreAuto", { name: skill.name });
            return (
              <span key={skill.name} role="listitem" className="skill-chip is-skipped" title={t("skillSkippedTitle")}>
                <span className="skill-chip-name">{skill.name}</span>
                <button
                  type="button"
                  className="skill-chip-x"
                  aria-label={action}
                  title={action}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => restore(skill)}
                >
                  <IconPlus size={12} />
                </button>
              </span>
            );
          })}
          {attached.length === 0 && setAside.length === 0 && (
            <span className="skillbar-none">{auto ? t("skillBarNone") : t("skillBarAutoOff")}</span>
          )}
        </div>
        <button
          type="button"
          className="skillbar-add"
          aria-expanded={pickerOpen}
          title={t("skillPick")}
          aria-label={t("skillPick")}
          onClick={() => {
            setPickerOpen((open) => !open);
            setError("");
          }}
        >
          {t("skillPickShort")}
        </button>
      </div>

      {pickerOpen && (
        <div className="skill-picker">
          <input
            ref={pickerInput}
            className="skill-picker-input"
            type="text"
            value={query}
            placeholder={t("skillPickPlaceholder")}
            aria-label={t("skillPickPlaceholder")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Escape closes the picker; Enter pins the first skill found. Neither submits.
              if (event.key === "Escape") {
                event.preventDefault();
                closePicker();
              } else if (event.key === "Enter") {
                event.preventDefault();
                const first = shown.find((skill) => !pinned.includes(skill.name) && !fromProject.includes(skill.name));
                if (first && !busy) void pin(first.name);
              }
            }}
          />
          <ul className="skill-picker-list" aria-label={t("skillPickPlaceholder")}>
            {shown.map((skill) => {
              // A skill the session or the project already brings cannot be pinned again.
              const alreadyPinned = pinned.includes(skill.name);
              const alreadyFromProject = fromProject.includes(skill.name);
              return (
                <li key={skill.name}>
                  <button
                    type="button"
                    className="skill-picker-item"
                    disabled={alreadyPinned || alreadyFromProject || busy}
                    title={
                      alreadyPinned ? t("skillPinnedTitle") : alreadyFromProject ? t("skillProjectTitle") : skill.description
                    }
                    onClick={() => void pin(skill.name)}
                  >
                    <span className="skill-picker-name">{skill.name}</span>
                    <span className="skill-picker-src">
                      {skill.source}
                      {skill.needs ? ` · ${t("skillSourceMissing", { tools: skill.needs.join(", ") })}` : ""}
                    </span>
                    <span className="skill-picker-desc">{skill.description}</span>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="skill-picker-empty">{t("skillBaseNoMatch")}</li>}
          </ul>
          {hidden > 0 && <p className="skill-picker-more">{t("skillBaseMore", { count: hidden })}</p>}
        </div>
      )}

      {error && <p className="skillbar-error">{error}</p>}
    </div>
  );
};
