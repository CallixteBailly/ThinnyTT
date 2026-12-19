import React, { useCallback, useId, useState } from "react";
import type { BaseSkill, ProjectRecord, ProjectSkillUsage, SkillSummary, SkillUseStat } from "@thinnytt/shared";
import { api } from "../../api";
import { useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { useProjectRead } from "../../useProjectRead";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { SkillScopeEditor } from "../SkillScopeEditor";

export interface SkillRead {
  name: string;
  source: string | null;
  path: string;
  content: string;
}

/**
 * The text of a skill without its front matter: the head of the reader already gives the name
 * and the source, and the file opens with the YAML block that says them again. The front matter
 * opens on a first line of `---` alone and closes on the next line of `---` alone; the line
 * breaks that follow the closing go too. A text that opens otherwise, or whose front matter
 * never closes, comes back as it is. The opening line alone holds nothing: empty.
 */
export function skillBody(text: string): string {
  const lines = text.split("\n");
  if ((lines[0] ?? "").replace(/\r$/, "") !== "---") return text;
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? "").replace(/\r$/, "") !== "---") continue;
    let rest = lines.slice(index + 1).join("\n");
    while (rest.startsWith("\r") || rest.startsWith("\n")) rest = rest.slice(1);
    return rest;
  }
  // No closing line: only the opening alone is a text of its own, and it holds nothing.
  return lines.length === 1 || (lines.length === 2 && lines[1] === "") ? "" : text;
}

/** A skill open in the console: its text as Markdown. */
export const SkillReader: React.FC<{ skill: SkillRead; onClose: () => void }> = ({ skill, onClose }) => {
  const t = useT();
  const uid = useId();
  const head = `${uid}-head`;
  return (
    <section className="journal-section skread" aria-labelledby={head}>
      <h2 id={head} className="journal-head">
        {skill.name}
        {skill.source ? <span className="brs-hint">{skill.source}</span> : null}
        <button type="button" className="mini-btn" onClick={onClose}>
          {t("skillsReadClose")}
        </button>
      </h2>
      <p className="report-path">{skill.path}</p>
      <ChatMarkdown text={skillBody(skill.content)} className="skread-body" />
    </section>
  );
};

const UsedList: React.FC<{ id: string; title: string; stats: SkillUseStat[]; nowMs: number; onRead: (stat: SkillUseStat) => void }> = ({ id, title, stats, nowMs, onRead }) => {
  const t = useT();
  const lang = useLang();
  return (
    <section className="journal-section" aria-labelledby={id}>
      <h3 id={id} className="journal-subhead">
        {title}
        <span className="journal-count">{stats.length}</span>
      </h3>
      {stats.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
      <ul className="skse-list">
        {stats.map((stat) => (
          <li key={stat.name} className="skse-row">
            <div className="skse-main">
              <span className="brs-name">{stat.name}</span>
              {stat.source ? <span className="skse-desc">{stat.source}</span> : null}
            </div>
            <span className="skse-state">
              {stat.sessions === 1
                ? t("skillsUsedTimesOne", { count: stat.count })
                : t("skillsUsedTimes", { count: stat.count, sessions: stat.sessions })}
              {stat.lastUsedAt ? ` · ${formatRelativeTime(stat.lastUsedAt, lang, nowMs)}` : ""}
            </span>
            <button type="button" className="mini-btn" onClick={() => onRead(stat)}>
              {t("skillsRead")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** The part of the base when it answers with no skill at all: the sources are listed, none is installed. */
export const BaseMissing: React.FC = () => {
  const t = useT();
  const uid = useId();
  const head = `${uid}-base`;
  return (
    <section className="journal-section" aria-labelledby={head}>
      <h2 id={head} className="journal-head">{t("inspectSourcesHead")}</h2>
      <p className="journal-empty">{t("skillBaseMissing")}</p>
    </section>
  );
};

/** What the project used, read from its transcripts: offered with its orders, opened by its agents. */
export const SkillsUsed: React.FC<{ usage: ProjectSkillUsage; onRead: (stat: SkillUseStat) => void }> = ({ usage, onRead }) => {
  const t = useT();
  const uid = useId();
  const nowMs = Date.now();
  const quiet = usage.offered.length === 0 && usage.opened.length === 0;
  const usedHead = `${uid}-used`;
  const offeredHead = `${uid}-offered`;
  const openedHead = `${uid}-opened`;
  return (
    <section className="journal-section" aria-labelledby={usedHead}>
      <h2 id={usedHead} className="journal-head">{t("skillsUsedHead")}</h2>
      <p className="brs-hint">{t("skillsUsedHint")}</p>
      {/* Nothing used yet: the word of the section alone. Two heads over two empty lists would say
          the same three times. */}
      {quiet ? (
        <p className="journal-empty">{t("skillsUsedNone")}</p>
      ) : (
        <>
          <UsedList id={offeredHead} title={t("skillsUsedOffered")} stats={usage.offered} nowMs={nowMs} onRead={onRead} />
          <UsedList id={openedHead} title={t("skillsUsedOpened")} stats={usage.opened} nowMs={nowMs} onRead={onRead} />
        </>
      )}
    </section>
  );
};

/** The skills of the tab Compétences et agents: what the project used, what it calls on, its folder. */
export const SkillsSection: React.FC<{ project: ProjectRecord; refreshKey: number; onProject: (project: ProjectRecord) => void }> = ({ project, refreshKey, onProject }) => {
  const t = useT();
  const uid = useId();
  const baseHead = `${uid}-base`;
  const localHead = `${uid}-local`;
  const [reading, setReading] = useState<SkillRead | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const readUsage = useCallback((id: string) => api.getProjectSkillUsage(id).then((res) => res.usage), []);
  const usage = useProjectRead(project.id, refreshKey, readUsage, { minIntervalMs: 30_000 });
  // The base and its sources: the answer of getSkillBase carries both.
  const readBase = useCallback(async (_id: string) => {
    const res = await api.getSkillBase("");
    return { sources: res.sources, skills: res.skills };
  }, []);
  const base = useProjectRead(project.id, refreshKey, readBase, { minIntervalMs: 60_000 });
  // The folder alone: listSkills answers the skills of the home too.
  const readLocal = useCallback((_id: string) => api.listSkills(project.path).then((res) => res.skills.filter((skill) => skill.origin === "project")), [project.path]);
  const local = useProjectRead(project.id, refreshKey, readLocal, { minIntervalMs: 60_000 });

  const read = (target: { name?: string; path?: string }) => {
    setFailure(null);
    api.readProjectSkill(project.id, target).then(
      (res) => setReading(res.skill),
      (err) => setFailure(err instanceof Error ? err.message : String(err)),
    );
  };
  // The search touches the whole base and nothing of this project, so it never changes.
  const search = useCallback(async (query: string): Promise<BaseSkill[]> => (await api.getSkillBase(query)).skills.slice(0, 12), []);

  return (
    <div className="skse">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      {usage.data ? <SkillsUsed usage={usage.data} onRead={(stat) => read(stat.source ? { name: stat.name } : { path: stat.path ?? "" })} /> : usage.error ? <p className="journal-empty t-error">{t("skillsUnavailable")}</p> : null}
      {reading ? <SkillReader skill={reading} onClose={() => setReading(null)} /> : null}
      {base.data ? (
        base.data.skills.length === 0 ? (
          // The base answers with no skill: the settings say it is not installed, this part says
          // the same instead of mounting the editor over bare empty lists.
          <BaseMissing />
        ) : (
          <SkillScopeEditor
            key={project.id}
            projectId={project.id}
            scope={project.skills ?? { sources: [], skills: [] }}
            scopeUpdatedAt={project.updatedAt}
            sources={base.data.sources}
            baseSkills={base.data.skills}
            onSearchSkills={search}
            onSaved={onProject}
            onRead={(skill) => read({ name: skill.name })}
          />
        )
      ) : base.error ? (
        <section className="journal-section" aria-labelledby={baseHead}>
          <h2 id={baseHead} className="journal-head">{t("inspectSourcesHead")}</h2>
          <p className="journal-empty t-error">{t("skillsUnavailable")}</p>
        </section>
      ) : null}
      <section className="journal-section" aria-labelledby={localHead}>
        <h2 id={localHead} className="journal-head">{t("skillsLocalHead")}</h2>
        {local.data && local.data.length > 0 ? (
          <ul className="skse-list">
            {local.data.map((skill: SkillSummary) => (
              <li key={skill.path} className="skse-row">
                <div className="skse-main">
                  <span className="brs-name">{skill.name}</span>
                  {skill.description ? <span className="skse-desc">{skill.description}</span> : null}
                </div>
                <button type="button" className="mini-btn" onClick={() => read({ path: skill.path })}>
                  {t("skillsRead")}
                </button>
              </li>
            ))}
          </ul>
        ) : local.error ? (
          <p className="journal-empty t-error">{t("skillsUnavailable")}</p>
        ) : (
          <p className="journal-empty">{t("skillsLocalNone")}</p>
        )}
      </section>
    </div>
  );
};
