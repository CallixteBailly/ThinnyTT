import React, { useEffect, useId, useRef, useState } from "react";
import type { BaseSkill, ProjectRecord, ProjectSkillScope, SkillSourceInfo } from "@thinnytt/shared";
import { api } from "../api";
import { labelColon, tr, useLang, useT } from "../i18n";
import { capSkills } from "../skillTools";
import { SkillFolderCard } from "./SkillFolderCard";

const SEARCH_RESULTS = 12;
const SEARCH_DEBOUNCE_MS = 200;
/** How many notes by project the daemon keeps (its PROJECT_NOTE_MAX): a thirteenth needs one taken out first. */
const NOTE_MAX = 12;

/** True when a note on this skill cannot be kept any more: the cap is reached and the skill has none yet. */
export function noteCapReached(scope: ProjectSkillScope, name: string): boolean {
  return Object.keys(scope.notes ?? {}).length >= NOTE_MAX && !scope.notes?.[name];
}

/** The chips of a line typed by the owner: split on commas and spaces, the empty ones left out, without doubles. */
export function chipsOf(text: string): string[] {
  const chips: string[] = [];
  for (const word of text.split(/[\s,]+/)) {
    const chip = word.trim();
    if (chip && !chips.includes(chip)) chips.push(chip);
  }
  return chips;
}

export type SkillState = "pinned" | "excluded" | "out" | "open";

/** The state of a skill of the base for a project. */
export function skillState(skill: { name: string; source: string }, scope: ProjectSkillScope): SkillState {
  if (scope.skills.includes(skill.name)) return "pinned";
  if (scope.excluded?.includes(skill.name)) return "excluded";
  if (scope.sources.length > 0 && !scope.sources.includes(skill.source)) return "out";
  return "open";
}

/** A scope sent to the daemon for a project: shown at once, kept until the props carry an answer as recent. */
export interface SentScope {
  id: string;
  /** The date the daemon answered, null while it has not. */
  at: string | null;
  skills: ProjectSkillScope;
}

/**
 * The scope an editor shows: the one sent while the daemon answers, and after its answer until the
 * props carry a record as recent or newer; the props from the start when the sent scope belongs to
 * another project. Without a date on the props, the answered scope stays: there is nothing to
 * compare it against.
 */
export function scopeShown(
  sent: SentScope | null,
  projectId: string,
  scopeUpdatedAt: string | null | undefined,
  scope: ProjectSkillScope,
): ProjectSkillScope {
  if (!sent || sent.id !== projectId) return scope;
  if (sent.at === null || !scopeUpdatedAt) return sent.skills;
  return sent.at > scopeUpdatedAt ? sent.skills : scope;
}

const STATE_KEYS = { pinned: "skillsStatePinned", excluded: "skillsStateExcluded", out: "skillsStateOut", open: "skillsStateOpen" } as const;

const SkillLine: React.FC<{
  name: string;
  source?: string | null;
  description?: string | null;
  state: string;
  /** What may be done with the skill, in the order the buttons show: one or two of them. */
  actions: ReadonlyArray<{ label: string; ariaLabel?: string; run: () => void }>;
  onRead?: () => void;
  onNote?: () => void;
}> = ({ name, source, description, state, actions, onRead, onNote }) => {
  const t = useT();
  return (
    <li className="skse-row">
      <div className="skse-main">
        <span className="brs-name">{name}</span>
        {description ? <span className="skse-desc">{source ? `${source} · ${description}` : description}</span> : null}
      </div>
      <span className="skse-state">{state}</span>
      {onRead ? (
        <button type="button" className="mini-btn" onClick={onRead}>
          {t("skillsRead")}
        </button>
      ) : null}
      {onNote ? (
        <button type="button" className="mini-btn" onClick={onNote}>
          {t("skillsNoteLabel")}
        </button>
      ) : null}
      {actions.map((item) => (
        <button key={item.label} type="button" className="mini-btn" onClick={item.run} aria-label={item.ariaLabel}>
          {item.label}
        </button>
      ))}
    </li>
  );
};

export interface SkillSearchListProps {
  results: readonly BaseSkill[];
  scope: ProjectSkillScope;
  /** The change of scope the action of a skill asks. */
  onChange: (change: Partial<ProjectSkillScope>) => void;
  onRead?: (skill: BaseSkill) => void;
  onNote?: (skill: BaseSkill) => void;
}

/** The results of a search of the base, each with its state for the project and what may be done with it. */
export const SkillSearchList: React.FC<SkillSearchListProps> = ({ results, scope, onChange, onRead, onNote }) => {
  const t = useT();
  return (
    <ul className="skse-list">
      {results.map((skill) => {
        const state = skillState(skill, scope);
        const out = (name: string) => (scope.excluded ?? []).filter((item) => item !== name);
        // A skill of a chosen source, as one out of scope, may be pinned or set aside: a pinned
        // skill goes with every order even out of scope, and the daemon takes any name in excluded.
        const pin = { label: t("skillsPin"), ariaLabel: t("skillsPinNamed", { name: skill.name }), run: () => onChange({ skills: [...scope.skills, skill.name] }) };
        const unpin = { label: t("skillsUnpin"), ariaLabel: t("skillsUnpinNamed", { name: skill.name }), run: () => onChange({ skills: scope.skills.filter((item) => item !== skill.name) }) };
        const exclude = { label: t("skillsExclude"), ariaLabel: t("skillsExcludeNamed", { name: skill.name }), run: () => onChange({ excluded: [...(scope.excluded ?? []), skill.name] }) };
        const restore = { label: t("skillsRestore"), ariaLabel: t("skillsRestoreNamed", { name: skill.name }), run: () => onChange({ excluded: out(skill.name) }) };
        const actions = {
          pinned: [unpin],
          excluded: [restore],
          out: [pin, exclude],
          open: [pin, exclude],
        }[state];
        return <SkillLine key={skill.name} name={skill.name} source={skill.source} description={skill.description} state={t(STATE_KEYS[state])} actions={actions} onRead={onRead ? () => onRead(skill) : undefined} onNote={onNote ? () => onNote(skill) : undefined} />;
      })}
    </ul>
  );
};

export interface SkillScopeEditorProps {
  projectId: string;
  /** The scope as it is registered. */
  scope: ProjectSkillScope;
  /** The date of the record the scope comes from: the scope sent stays shown while the record is older. */
  scopeUpdatedAt?: string | null;
  sources: readonly SkillSourceInfo[];
  baseSkills: readonly BaseSkill[];
  /** Searches the base. Absent: no search is offered. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
  /** The project as the daemon answered it after a change. */
  onSaved?: (project: ProjectRecord) => void;
  /** Opens a skill to be read, and lets a note be written on one. Absent in the settings. */
  onRead?: (skill: BaseSkill) => void;
  /** The level of the section heads: 3 under a heading of the settings, 2 alone. */
  headingLevel?: 2 | 3;
  /** Shows first what the folder of the project says and holds for its skills. On unless a test asks otherwise. */
  folder?: boolean;
}

/** What a project calls on in the skill base: its sources, its pinned skills, those set aside, and the whole base to search. */
export const SkillScopeEditor: React.FC<SkillScopeEditorProps> = ({ projectId, scope, scopeUpdatedAt, sources, baseSkills, onSearchSkills, onSaved, onRead, headingLevel = 2, folder = true }) => {
  const t = useT();
  const lang = useLang();
  const uid = useId();
  const head = (part: string) => `${uid}-${part}`;
  const Head: "h2" | "h3" = headingLevel === 3 ? "h3" : "h2";
  const [skillQuery, setSkillQuery] = useState("");
  const [results, setResults] = useState<BaseSkill[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  // The scope shown: the one sent while the daemon answers, then the one it answered, and the
  // props' one once the list of the projects carries a record as recent. Two boxes ticked quickly
  // each leave from what the first one sent.
  const [sent, setSent] = useState<SentScope | null>(null);
  // Only the last save sent may write the state: two saves in a row compose each from the scope
  // shown, so the newest carries everything and an older answer brings nothing back. Whichever
  // order the daemon answers in (first answer first, or first answer last), a stale handler sees
  // a counter that has moved on and leaves the state alone.
  const sequence = useRef(0);
  const shown: ProjectSkillScope = scopeShown(sent, projectId, scopeUpdatedAt, scope);

  // The search of the base: one request per pause in the word, not one per letter. The language is
  // a dependency, not the translator, which is built anew at each render: with it, each answer
  // would ask again.
  useEffect(() => {
    const text = skillQuery.trim();
    let live = true;
    if (!text || !onSearchSkills) {
      setResults(null);
      return () => {
        live = false;
      };
    }
    const timer = setTimeout(() => {
      onSearchSkills(text).then(
        (found) => {
          if (live) {
            setResults(found);
            setFailure(null);
          }
        },
        () => {
          // The base was not read: the editor says so, and does not call that an empty search.
          if (live) {
            setResults(null);
            setFailure(tr(lang, "memoryFailed"));
          }
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [skillQuery, onSearchSkills, lang]);

  const save = (change: Partial<ProjectSkillScope>) => {
    const next: ProjectSkillScope = { sources: shown.sources, skills: shown.skills, ...(shown.excluded ? { excluded: shown.excluded } : {}), ...(shown.notes ? { notes: shown.notes } : {}), ...change };
    // The skill whose note this save touches, when it touches one: a refusal of the daemon names it.
    const noteSkill = change.notes
      ? Object.keys({ ...shown.notes, ...change.notes }).find((key) => (shown.notes ?? {})[key] !== change.notes?.[key])
      : undefined;
    const mine = ++sequence.current;
    setSent({ id: projectId, at: null, skills: next });
    setFailure(null);
    api.setProjectSkills(projectId, next).then(
      (res) => {
        // An answer of a save that is no longer the last one is dropped: the last save carries
        // every change composed from the scope shown.
        if (mine !== sequence.current) return;
        setSent({ id: projectId, at: res.project.updatedAt, skills: res.project.skills ?? next });
        onSaved?.(res.project);
      },
      (err) => {
        if (mine !== sequence.current) return;
        setSent(null);
        if (noteSkill && (err as { status?: number }).status === 400) {
          setFailure(t("skillsNoteRefused", { name: noteSkill }));
        } else if (err instanceof Error) {
          setFailure(err.message);
        } else {
          setFailure(t("skillsSaveFailed"));
        }
      },
    );
  };
  const toggleSource = (id: string) => save({ sources: shown.sources.includes(id) ? shown.sources.filter((item) => item !== id) : [...shown.sources, id] });
  const pinned = baseSkills.filter((skill) => shown.skills.includes(skill.name));
  const setAside = baseSkills.filter((skill) => shown.excluded?.includes(skill.name));
  const { shown: found, hidden } = capSkills(results ?? [], SEARCH_RESULTS);
  const action = (label: string, run: () => void, ariaLabel?: string) => ({ label, ariaLabel, run });
  // The note opens filled with what is already written for this skill in this project.
  const openNote = (name: string) => {
    setNoteFor(name);
    setNoteText(shown.notes?.[name] ?? "");
  };
  // The daemon keeps twelve notes by project: one more needs one taken out first, so the editor
  // says so instead of letting a note be written for nothing.
  const noteCapped = noteFor !== null && noteCapReached(shown, noteFor);

  return (
    <div className="skse">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      {folder ? <SkillFolderCard projectId={projectId} scope={shown} scopeUpdatedAt={scopeUpdatedAt} onSaved={onSaved} headingLevel={headingLevel} /> : null}
      <section className="journal-section" aria-labelledby={head("sources")}>
        <Head id={head("sources")} className="journal-head">{t("inspectSourcesHead")}</Head>
        <ul className="skse-list is-sources">
          {sources.map((item) => (
            <li key={item.id} className="skse-row">
              <label className="skse-switch">
                <input type="checkbox" checked={shown.sources.includes(item.id)} onChange={() => toggleSource(item.id)} />
                <span>{item.name}</span>
              </label>
              <span className="skse-state">{t(item.count === 1 ? "skillCountOne" : "skillCountMany", { count: item.count })}</span>
              {/* A state, not a second count: the faint ink and a dot that ties it to the line */}
              {!item.ready ? <span className="skse-state skse-absent">· {t("skillsSourceNotReady")}</span> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="journal-section" aria-labelledby={head("pinned")}>
        <Head id={head("pinned")} className="journal-head">{t("skillsPinnedHead")}<span className="journal-count">{pinned.length}</span></Head>
        {pinned.length === 0 ? <p className="journal-empty">{t("skillsPinnedNone")}</p> : null}
        <ul className="skse-list">
          {pinned.map((skill) => (
            <SkillLine
              key={skill.name}
              name={skill.name}
              description={skill.description}
              state={t(STATE_KEYS.pinned)}
              actions={[action(t("skillsUnpin"), () => save({ skills: shown.skills.filter((item) => item !== skill.name) }), t("skillsUnpinNamed", { name: skill.name }))]}
              onRead={onRead ? () => onRead(skill) : undefined}
              onNote={() => openNote(skill.name)}
            />
          ))}
        </ul>
      </section>

      <section className="journal-section" aria-labelledby={head("excluded")}>
        <Head id={head("excluded")} className="journal-head">{t("skillsExcludedHead")}<span className="journal-count">{setAside.length}</span></Head>
        {setAside.length === 0 ? <p className="journal-empty">{t("skillsExcludedNone")}</p> : null}
        <ul className="skse-list">
          {setAside.map((skill) => (
            <SkillLine
              key={skill.name}
              name={skill.name}
              description={skill.description}
              state={t(STATE_KEYS.excluded)}
              actions={[action(t("skillsRestore"), () => save({ excluded: (shown.excluded ?? []).filter((item) => item !== skill.name) }), t("skillsRestoreNamed", { name: skill.name }))]}
            />
          ))}
        </ul>
      </section>

      {onSearchSkills ? (
        <section className="journal-section" aria-labelledby={head("all")}>
          <Head id={head("all")} className="journal-head">{t("skillsAllHead")}</Head>
          <input type="search" className="report-search" value={skillQuery} placeholder={t("skillsSearchPlaceholder")} onChange={(event) => setSkillQuery(event.target.value)} />
          {results && found.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
          <SkillSearchList results={found} scope={shown} onChange={save} onRead={onRead} onNote={(skill) => openNote(skill.name)} />
          {hidden > 0 ? <p className="journal-empty">{t("skillBaseMore", { count: hidden })}</p> : null}
        </section>
      ) : null}

      {noteFor ? (
        <section className="journal-section" aria-labelledby={head("note")}>
          <Head id={head("note")} className="journal-head">{t("skillsNoteLabel")}{labelColon(lang)}{noteFor}</Head>
          {noteCapped ? (
            <p className="journal-empty">{t("skillsNoteCap")}</p>
          ) : (
            <textarea className="skse-note" value={noteText} maxLength={500} rows={3} placeholder={t("skillsNotePlaceholder")} onChange={(event) => setNoteText(event.target.value)} />
          )}
          <div className="kcard-actions">
            {!noteCapped ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const notes = { ...(shown.notes ?? {}) };
                  if (noteText.trim()) notes[noteFor] = noteText.trim();
                  else delete notes[noteFor];
                  save({ notes });
                  setNoteFor(null);
                  setNoteText("");
                }}
              >
                {t("skillsNoteSave")}
              </button>
            ) : null}
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setNoteFor(null);
                setNoteText("");
              }}
            >
              {t("actionCancel")}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
};
