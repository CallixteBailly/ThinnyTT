import React, { useEffect, useId, useState } from "react";
import type {
  ProjectRecord,
  ProjectSkillFolderReading,
  ProjectSkillLinksOutcome,
  ProjectSkillScope,
  ProjectSkillStack,
} from "@thinnytt/shared";
import { api } from "../api";
import { type Translate, tr, useLang, useT } from "../i18n";

/** How many frameworks the line of a folder names before it counts the rest. */
const TOOLS_SHOWN = 6;

/** The frameworks of a stack as a line reads them: Prisma with its major version, six names then a count. */
export function stackLine(stack: ProjectSkillStack, t: Translate): string {
  const tools = stack.tools.map((tool) => (tool === "Prisma" && stack.prismaMajor !== null ? `Prisma ${stack.prismaMajor}` : tool));
  const shown = tools.slice(0, TOOLS_SHOWN);
  return tools.length > shown.length ? `${shown.join(", ")}, ${t("skillsFolderMoreTools", { count: tools.length - shown.length })}` : shown.join(", ");
}

/** What a reading of the folder says about the scope of a project: where the scope comes from, and what the folder announces. */
export function scopeOrigin(scope: ProjectSkillScope, reading: ProjectSkillFolderReading | null, failure: string | null, t: Translate): string {
  if (!reading) return failure ?? t("skillsFolderReading");
  if (!reading.exists) return t("skillsFolderMissing");
  const open = scope.sources.length === 0 && scope.skills.length === 0;
  const folder = reading.scope;
  const tools = t("skillsFolderAnnounces", { tools: stackLine(reading.stack, t) });
  if (scope.setBy === "folder") {
    return folder ? t("skillsFolderScopeFromFolder", { tools: stackLine(reading.stack, t) }) : t("skillsFolderScopeFromFolderGone");
  }
  if (open) {
    return folder ? t("skillsFolderScopeWholeFolder", { tools: stackLine(reading.stack, t) }) : `${t("skillsFolderScopeWhole")} ${t("skillsFolderNoFramework")}`;
  }
  return `${t("skillsFolderScopeByHand")} ${folder ? tools : t("skillsFolderNoFramework")}`;
}

/** What a reading of the folder asked of the links, in a word: disabled, nothing to link, or how many stand. */
export function linksLine(scope: ProjectSkillScope, reading: ProjectSkillFolderReading, t: Translate): string {
  const links = reading.links;
  if (!links.enabled) return t("skillsFolderDisabled");
  if (links.skills.length === 0) {
    const open = scope.sources.length === 0 && scope.skills.length === 0;
    return open ? t("skillsFolderOpenLinks") : t("skillsFolderNoneToLink");
  }
  return t(links.skills.length === 1 ? "skillsFolderLinkedOne" : "skillsFolderLinkedMany", { count: links.skills.length });
}

/** What writing the links did, in a line: the skills linked and the links removed, or that nothing changed. */
export function outcomeLine(outcome: ProjectSkillLinksOutcome, t: Translate): string {
  const parts = [
    outcome.linked.length === 1 ? t("skillsFolderOutcomeLinkedOne") : outcome.linked.length > 1 ? t("skillsFolderOutcomeLinkedMany", { count: outcome.linked.length }) : "",
    outcome.removed.length === 1 ? t("skillsFolderOutcomeRemovedOne") : outcome.removed.length > 1 ? t("skillsFolderOutcomeRemovedMany", { count: outcome.removed.length }) : "",
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(", ")}.` : t("skillsFolderOutcomeNothing");
}

/** The two folders of a project where its skills are linked: the shared one, and the one Claude Code reads beside it. */
const LINK_FOLDERS = [".agents/skills", ".claude/skills"] as const;

export interface SkillFolderFactsProps {
  /** The scope as it is registered. */
  scope: ProjectSkillScope;
  /** What the daemon last answered about the folder; null while it is read, or when it could not be. */
  reading: ProjectSkillFolderReading | null;
  /** Why the folder could not be read; null when it was. */
  failure: string | null;
  busy: boolean;
  /** What the last reading asked here wrote; null when none was asked. */
  outcome: ProjectSkillLinksOutcome | null;
  onReread: () => void;
  /** The level of the heading: 3 under a heading of the settings, 2 alone. */
  headingLevel: 2 | 3;
}

/**
 * What the folder of a project says and holds for its skills: where the scope comes from, the
 * skills linked into the folder, and the way to read the folder again. Drawn from what the
 * daemon answered, never from the folder itself.
 */
export const SkillFolderFacts: React.FC<SkillFolderFactsProps> = ({ scope, reading, failure, busy, outcome, onReread, headingLevel }) => {
  const t = useT();
  const uid = useId();
  const Head: "h2" | "h3" = headingLevel === 3 ? "h3" : "h2";
  const links = reading?.links;
  const linked = links && links.enabled ? links.skills : [];
  // A reading asked here goes over a scope the owner set by hand: it is said before the press.
  const warns = Boolean(reading?.exists) && scope.setBy !== "folder" && (scope.sources.length > 0 || scope.skills.length > 0);

  return (
    <section className="journal-section skfc" aria-labelledby={`${uid}-head`}>
      <Head id={`${uid}-head`} className="journal-head">{t("skillsFolderHead")}</Head>
      <dl className="skfc-facts">
        <dt>{t("skillsFolderScopeKey")}</dt>
        <dd>{scopeOrigin(scope, reading, failure, t)}</dd>
        {reading ? (
          <>
            <dt>{t("skillsFolderLinksKey")}</dt>
            <dd>
              {linksLine(scope, reading, t)}
              {linked.length > 0 ? (
                <>
                  <ul className="skfc-skills" aria-label={t("skillsFolderLinksKey")}>
                    {linked.map((skill) => (
                      <li key={skill.name}>
                        <span>{skill.name}</span>
                        {!skill.linked ? <span className="skse-state">{t("skillsFolderToLink")}</span> : null}
                      </li>
                    ))}
                    {links!.held.map((name) => (
                      <li key={name}>
                        <span>{name}</span>
                        <span className="skse-state">{t("skillsFolderHeld")}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="skfc-folders">
                    {t("skillsFolderFolders")} {LINK_FOLDERS.map((folder) => <code key={folder} className="is-code">{folder}</code>)}
                  </p>
                </>
              ) : null}
              {links?.enabled && !links.store ? <p className="journal-empty">{t("skillsFolderNoStore")}</p> : null}
            </dd>
          </>
        ) : null}
      </dl>
      {warns ? <p className="journal-empty">{t("skillsFolderRereadWarn")}</p> : null}
      <div className="kcard-actions">
        <button type="button" className="btn btn-sm" disabled={busy || !reading?.exists} onClick={onReread}>
          {t("skillsFolderReread")}
        </button>
        {outcome ? <span className="skse-state">{outcomeLine(outcome, t)}</span> : null}
      </div>
    </section>
  );
};

export interface SkillFolderCardProps {
  projectId: string;
  /** The scope as it is registered. */
  scope: ProjectSkillScope;
  /** The date of the record the scope comes from: the folder is read again when it changes. */
  scopeUpdatedAt?: string | null;
  /** The project as the daemon answered it after the folder was read again. */
  onSaved?: (project: ProjectRecord) => void;
  /** The level of the heading: 3 under a heading of the settings, 2 alone. */
  headingLevel?: 2 | 3;
}

/** The facts of the folder, read from the daemon when the card comes and whenever the scope changes. */
export const SkillFolderCard: React.FC<SkillFolderCardProps> = ({ projectId, scope, scopeUpdatedAt, onSaved, headingLevel = 2 }) => {
  const t = useT();
  const lang = useLang();
  const [reading, setReading] = useState<ProjectSkillFolderReading | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ProjectSkillLinksOutcome | null>(null);

  // The language is a dependency, not the translator: a new one is built at each render, and an
  // effect that depended on it would read the folder again after each of its own answers.
  useEffect(() => {
    let live = true;
    api.getProjectSkillFolder(projectId).then(
      (answer) => {
        if (!live) return;
        setReading(answer);
        setFailure(null);
      },
      () => {
        if (live) setFailure(tr(lang, "skillsFolderFailed"));
      },
    );
    return () => {
      live = false;
    };
  }, [projectId, scopeUpdatedAt, lang]);

  const reread = () => {
    setBusy(true);
    api.configureProjectSkills(projectId).then(
      (answer) => {
        setBusy(false);
        setReading({ exists: answer.exists, links: answer.links, stack: answer.stack, scope: answer.scope });
        // Nothing was written: the folder changed nothing, and the line says so.
        setOutcome(answer.outcome ?? { linked: [], kept: [], removed: [], held: [] });
        setFailure(null);
        onSaved?.(answer.project);
      },
      (err: unknown) => {
        setBusy(false);
        setFailure(err instanceof Error ? err.message : t("skillsFolderFailed"));
      },
    );
  };

  return (
    <SkillFolderFacts
      scope={scope}
      reading={reading}
      failure={failure}
      busy={busy}
      outcome={outcome}
      onReread={reread}
      headingLevel={headingLevel}
    />
  );
};
