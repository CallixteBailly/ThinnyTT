import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AssistantFact, BaseSkill, ProjectSkillScope } from "@thinnytt/shared";
import { api } from "../../api";
import { useLang, useT } from "../../i18n";
import { capSkills } from "../../skillTools";
import { IconClose } from "../Icons";
import { formatDay } from "../chat/transcript";
import {
  SettingBlock,
  SettingGroup,
  SettingItem,
  SettingList,
  SettingNote,
  SettingRow,
  SelectRow,
  SwitchRow,
  useSettings,
  useStr,
} from "./primitives";

/** The search waits for the end of the word: one request per pause, not one per letter. */
const SEARCH_DEBOUNCE_MS = 200;
/** Results of the search drawn at most: a fuller word narrows the rest. */
const SEARCH_RESULTS = 20;
/** While the tab is shown, the memory is read again: a note learned in the background appears then. */
const MEMORY_POLL_MS = 10_000;
/** How long the command that forgets everything waits for its second click. */
const CONFIRM_MS = 4000;
const EMPTY_SCOPE: ProjectSkillScope = { sources: [], skills: [] };

export interface ProjectsPaneProps {
  /** True while this tab is the one shown. */
  active: boolean;
  projects?: readonly { id: string; name: string; path: string; updatedAt: string; skills?: ProjectSkillScope }[];
  /** The skill base bundled with ThinnyTT, empty when it is not installed. */
  skillBase?: readonly BaseSkill[];
  /** The sources of that base. */
  skillSources?: readonly { id: string; name: string; count: number }[];
  /** Searches the base through the daemon, so a French word finds an English skill. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
}

/**
 * The tab Projets: for the project chosen, the skills of the base it works with, and its own
 * memory. Every change is saved at once. Nothing ticked in the skills: the whole base, as before.
 */
export const ProjectsPane: React.FC<ProjectsPaneProps> = ({
  active,
  projects = [],
  skillBase = [],
  skillSources = [],
  onSearchSkills,
}) => {
  const t = useT();
  const s = useStr();
  const lang = useLang();
  const { settings, change } = useSettings();
  const [chosen, setChosen] = useState("");
  const project = useMemo(
    () => projects.find((item) => item.id === chosen) ?? projects[0] ?? null,
    [projects, chosen],
  );
  const projectId = project?.id ?? "";

  // The scope sent for a project is shown at once, and kept until the list of the projects carries
  // an answer as recent: two boxes ticked quickly each leave from what the first one sent.
  const [sent, setSent] = useState<{ id: string; at: string | null; skills: ProjectSkillScope } | null>(null);
  const listedAt = project?.updatedAt ?? "";
  const scope: ProjectSkillScope =
    sent && sent.id === projectId && (sent.at === null || sent.at > listedAt)
      ? sent.skills
      : (project?.skills ?? EMPTY_SCOPE);

  const [skillQuery, setSkillQuery] = useState("");
  const [results, setResults] = useState<BaseSkill[] | null>(null);
  const [skillMessage, setSkillMessage] = useState("");
  const [facts, setFacts] = useState<AssistantFact[] | null>(null);
  const [factsFailed, setFactsFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The number of the project each read of the memory was asked for: an answer that comes back
  // after the project changed is dropped, never shown under another project.
  const askedFor = useRef(0);

  useEffect(
    () => () => {
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    },
    [],
  );

  const readFacts = useCallback((): void => {
    const ticket = askedFor.current;
    api.getProjectMemory(projectId).then(
      (res) => {
        if (askedFor.current !== ticket) return;
        setFacts(res.facts);
        setFactsFailed(false);
      },
      () => {
        if (askedFor.current === ticket) setFactsFailed(true);
      },
    );
  }, [projectId]);

  // The memory of the project: read again each time the project changes. Null says nothing was
  // read yet, and nothing empty is claimed then.
  useEffect(() => {
    askedFor.current += 1;
    setFacts(null);
    setFactsFailed(false);
    if (projectId) readFacts();
  }, [projectId, readFacts]);

  useEffect(() => {
    if (!active || !projectId) return;
    const timer = setInterval(readFacts, MEMORY_POLL_MS);
    return () => clearInterval(timer);
  }, [active, projectId, readFacts]);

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
            setSkillMessage("");
          }
        },
        () => {
          // The base was not read: the tab says so, and does not call that an empty search.
          if (live) {
            setResults(null);
            setSkillMessage(t("memoryFailed"));
          }
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [skillQuery, onSearchSkills, t]);
  const { shown, hidden } = capSkills(results ?? [], SEARCH_RESULTS);

  const saveScope = async (next: ProjectSkillScope) => {
    setSkillMessage("");
    setSent({ id: projectId, at: null, skills: next });
    try {
      const res = await api.setProjectSkills(projectId, next);
      setSent({ id: projectId, at: res.project.updatedAt, skills: res.project.skills ?? next });
    } catch (error) {
      // What the list of the projects says is then the truth again.
      setSent(null);
      setSkillMessage(error instanceof Error && error.message ? error.message : t("memoryFailed"));
    }
  };

  const toggleSource = (id: string, on: boolean) =>
    void saveScope({
      sources: on ? [...scope.sources, id] : scope.sources.filter((item) => item !== id),
      skills: scope.skills,
    });

  const toggleSkill = (name: string, on: boolean) =>
    void saveScope({
      sources: scope.sources,
      skills: on ? [...scope.skills, name] : scope.skills.filter((item) => item !== name),
    });

  const reload = async () => {
    const res = await api.getProjectMemory(projectId);
    setFacts(res.facts);
    setFactsFailed(false);
  };

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(done);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      setMessage(
        reason === "Fact refused" ? t("memoryFactRefused") : reason ? reason : t("memoryFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const keep = async () => {
    const text = draft.trim();
    if (!text) return;
    await run(async () => {
      await api.addProjectFact(projectId, text);
      setDraft("");
      await reload();
    }, t("memoryKept"));
  };

  // A first click arms the command, a second one runs it. Forgetting cannot be undone.
  const forgetAll = async () => {
    if (!confirming) {
      setConfirming(true);
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirming(false), CONFIRM_MS);
      return;
    }
    if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    setConfirming(false);
    await run(async () => {
      await api.clearProjectMemory(projectId);
      await reload();
    }, t("memoryForgotten"));
  };

  const options = useMemo(() => projects.map((item) => ({ value: item.id, label: item.name })), [projects]);

  return (
    <div className="settings-column">
      <SettingGroup>
        {project === null ? (
          <SettingRow label={s("projectsEmpty")} />
        ) : (
          <>
            <SelectRow
              id="set-project"
              label={t("project")}
              value={projectId}
              options={options}
              onChange={setChosen}
            />
            <SettingRow label={s("projectFolder")} description={project.path} />
          </>
        )}
      </SettingGroup>

      {project !== null && (
        <>
          <SettingGroup
            title={s("projectSkillsTitle")}
            hint={skillSources.length > 0 ? s("projectSkillsHint") : t("skillBaseMissing")}
          >
            {skillSources.map((source) => (
              <SwitchRow
                key={source.id}
                id={`set-project-source-${source.id}`}
                label={source.name}
                description={t(source.count === 1 ? "skillCountOne" : "skillCountMany", { count: source.count })}
                checked={scope.sources.includes(source.id)}
                onChange={(on) => toggleSource(source.id, on)}
              />
            ))}
            <SettingRow
              label={s("projectSkillsSingle")}
              description={scope.skills.length === 0 ? s("projectSkillsNoSingle") : undefined}
              wide={scope.skills.length > 0}
            >
              {scope.skills.length > 0 && (
                <div className="cua-actions">
                  {scope.skills.map((name) => (
                    <span key={name} className="skill-chip is-pinned">
                      <span className="skill-chip-name">{name}</span>
                      <button
                        type="button"
                        className="skill-chip-x"
                        aria-label={s("projectSkillsRemove", { name })}
                        title={s("projectSkillsRemove", { name })}
                        onClick={() => toggleSkill(name, false)}
                      >
                        <IconClose size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </SettingRow>
            {skillBase.length > 0 && (
              <SettingRow label={s("projectSkillsSearch")} htmlFor="set-project-skill-search" wide>
                <div className="set-control">
                  <input
                    id="set-project-skill-search"
                    className="field"
                    type="text"
                    value={skillQuery}
                    placeholder={s("projectSkillsSearchPlaceholder")}
                    onChange={(event) => setSkillQuery(event.target.value)}
                  />
                </div>
              </SettingRow>
            )}
            {results !== null && shown.length === 0 && <SettingRow label={t("skillBaseNoMatch")} />}
            {shown.map((skill, index) => (
              <SwitchRow
                key={skill.name}
                id={`set-project-skill-${index}`}
                label={skill.name}
                description={`${skill.source} · ${skill.description}`}
                checked={scope.skills.includes(skill.name)}
                onChange={(on) => toggleSkill(skill.name, on)}
              />
            ))}
            {results !== null && hidden > 0 && <SettingNote>{t("skillBaseMore", { count: hidden })}</SettingNote>}
            {skillMessage && <SettingNote live>{skillMessage}</SettingNote>}
          </SettingGroup>

          <SettingGroup title={s("projectMemoryTitle")} hint={s("projectMemoryHint")}>
            <SwitchRow
              id="set-project-memory"
              label={s("projectMemoryLearn")}
              description={s("projectMemoryLearnDesc")}
              checked={settings.projectMemory ?? true}
              onChange={(on) => void change({ projectMemory: on })}
            />
            <SettingRow label={s("projectMemoryAddLabel")} htmlFor="set-project-fact" wide>
              <div className="set-control">
                <input
                  id="set-project-fact"
                  className="field"
                  type="text"
                  maxLength={200}
                  value={draft}
                  placeholder={s("projectMemoryAddPlaceholder")}
                  onChange={(event) => setDraft(event.target.value)}
                  // Enter keeps the note alone: no form is sent.
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && draft.trim()) {
                      event.preventDefault();
                      void keep();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || draft.trim().length === 0}
                  onClick={() => void keep()}
                >
                  {t("memoryKeep")}
                </button>
              </div>
            </SettingRow>
            {facts === null ? (
              <SettingRow label={factsFailed ? s("projectMemoryUnread") : s("reading")} />
            ) : facts.length === 0 ? (
              <SettingRow label={t("memoryEmpty")} />
            ) : (
              <SettingList label={s("projectMemoryTitle")}>
                {facts.map((fact) => (
                  <SettingItem
                    key={fact.id}
                    label={fact.text}
                    description={`${t("memoryFactSince", { date: formatDay(fact.createdAt, lang) })}${
                      fact.source === "user" ? ` · ${t("memoryByHand")}` : ""
                    }`}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void run(() => api.deleteProjectFact(projectId, fact.id).then(reload), t("memoryForgotten"))
                      }
                    >
                      {t("memoryForgetOne")}
                    </button>
                  </SettingItem>
                ))}
              </SettingList>
            )}
            <SettingBlock>
              <div className="cua-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={busy || facts === null || facts.length === 0}
                  onClick={() => void forgetAll()}
                >
                  {confirming ? t("memoryConfirm") : s("projectMemoryForgetAll")}
                </button>
              </div>
              <SettingNote live>{message}</SettingNote>
            </SettingBlock>
          </SettingGroup>
        </>
      )}
    </div>
  );
};
