import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AssistantFact, BaseSkill, ProjectSkillScope, SkillSourceInfo } from "@thinnytt/shared";
import { api } from "../../api";
import { useLang, useT } from "../../i18n";
import { PathText } from "../PathText";
import { SkillScopeEditor } from "../SkillScopeEditor";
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
  skillSources?: readonly SkillSourceInfo[];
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
            {/* A path is an identifier: the mono type, whole in the tooltip of the row, wrapped after its slashes */}
            <SettingRow label={s("projectFolder")} description={<span className="is-code" title={project.path}><PathText value={project.path} /></span>} />
          </>
        )}
      </SettingGroup>

      {project !== null && (
        <>
          <SettingGroup
            title={s("projectSkillsTitle")}
            hint={skillSources.length > 0 ? s("projectSkillsHint") : t("skillBaseMissing")}
          >
            <SkillScopeEditor
              projectId={project.id}
              scope={project.skills ?? EMPTY_SCOPE}
              scopeUpdatedAt={project.updatedAt}
              sources={skillSources}
              baseSkills={skillBase}
              onSearchSkills={skillBase.length > 0 ? onSearchSkills : undefined}
              headingLevel={3}
            />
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
