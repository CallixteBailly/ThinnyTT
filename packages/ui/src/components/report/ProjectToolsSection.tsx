import React, { useCallback, useEffect, useRef, useState } from "react";
import type { HarnessFile, HarnessItem, HarnessKind, ProjectRecord } from "@thinnytt/shared";
import { api } from "../../api";
import { countsByKind, projectScopeItems } from "../../harness";
import { useLang, useT, type TKey } from "../../i18n";
import { str } from "../../settingsStrings";
import { useProjectRead } from "../../useProjectRead";
import { HarnessReader } from "../HarnessReader";
import { HarnessRows } from "../HarnessRows";

/**
 * The section Outils du dossier of the tab Compétences et agents: what the folders .claude,
 * .zcode and .agents of the project declare. The section keeps the state and the calls of the
 * daemon; what is drawn is the view below, fed with what the daemon answered, so a test renders
 * the drawing without faking the api.
 */

/** Why a word is said above the list: the inventory could not be read, or a file left it. */
export type ProjectToolsFailure = "inventory" | "gone";

/** The key of the count of a kind, one word at a time: singular, then plural. */
const COUNT_KEYS: Record<HarnessKind, { one: TKey; many: TKey }> = {
  skill: { one: "toolsCountSkillOne", many: "toolsCountSkillMany" },
  subagent: { one: "toolsCountSubagentOne", many: "toolsCountSubagentMany" },
  hook: { one: "toolsCountHookOne", many: "toolsCountHookMany" },
  command: { one: "toolsCountCommandOne", many: "toolsCountCommandMany" },
  plugin: { one: "toolsCountPluginOne", many: "toolsCountPluginMany" },
  mcp: { one: "toolsCountMcpOne", many: "toolsCountMcpMany" },
};

export interface ProjectToolsViewProps {
  /** What the inventory of the lane holds; null while the answer has not landed. */
  items: readonly HarnessItem[] | null;
  failure: ProjectToolsFailure | null;
  /** The file the reader holds open, null when the list alone is drawn. */
  file: HarnessFile | null;
  onRead: (path: string) => void;
  onFileClose: () => void;
}

/** The drawing of the section, without any call of its own. */
export const ProjectToolsView: React.FC<ProjectToolsViewProps> = ({ items, failure, file, onRead, onFileClose }) => {
  const t = useT();
  const lang = useLang();
  // The folders of the project alone: the items of the account and those of the plugins stay out.
  const mine = items === null ? null : projectScopeItems(items);
  const counts = mine ? countsByKind(mine) : [];
  return (
    <>
      {failure === "inventory" && <p className="harness-failure t-error">{t("inventoryFailure")}</p>}
      {failure === "gone" && <p className="harness-gone">{t("inventoryFileGone")}</p>}
      {file && <HarnessReader file={file} onClose={onFileClose} />}
      {mine === null ? (
        // The first reading: the same word the page Inventaire draws while it waits.
        failure === null ? <p className="harness-reading">{str(lang, "reading")}</p> : null
      ) : mine.length === 0 ? (
        <p className="harness-empty">{t("teamToolsEmpty")}</p>
      ) : (
        <>
          <p className="brs-hint">
            {counts
              .map(({ kind, count }) => t(COUNT_KEYS[kind][count === 1 ? "one" : "many"], { count }))
              .join(" · ")}
          </p>
          <HarnessRows items={mine} onRead={onRead} />
        </>
      )}
    </>
  );
};

export interface ProjectToolsSectionProps {
  project: ProjectRecord;
  refreshKey: number;
}

/** The section of the tab Compétences et agents: the inventory of the project read, drawn, and opened. */
export const ProjectToolsSection: React.FC<ProjectToolsSectionProps> = ({ project, refreshKey }) => {
  const [file, setFile] = useState<HarnessFile | null>(null);
  const [failure, setFailure] = useState<ProjectToolsFailure | null>(null);
  // The ask the answers in flight belong to: one taken at each click on Lire, so an answer that
  // comes back late is dropped instead of drawing what is no longer asked, as the page does.
  const ticket = useRef(0);
  // True while the section is mounted: an answer that lands after is dropped too.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // A project without a path declares nothing: nothing is read and the empty state is drawn.
  const read = useCallback(
    (id: string): Promise<readonly HarnessItem[]> =>
      project.path ? api.getHarness(id).then((res) => res.inventory.items) : Promise.resolve([]),
    [project.path],
  );
  const { data, error } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 60_000 });

  /** Opens the file of a row; one the inventory no longer holds is said by its own word. */
  const open = (path: string) => {
    const mine = ++ticket.current;
    setFailure(null);
    api.readHarnessFile(path).then(
      (res) => {
        if (!live.current || ticket.current !== mine) return;
        setFile(res.file);
      },
      (err: unknown) => {
        if (!live.current || ticket.current !== mine) return;
        const status = err instanceof Error ? (err as Error & { status?: number }).status : undefined;
        setFailure(status === 404 ? "gone" : "inventory");
      },
    );
  };

  return (
    <div className="skse">
      <ProjectToolsView
        items={data}
        failure={error ? "inventory" : failure}
        file={file}
        onRead={open}
        onFileClose={() => setFile(null)}
      />
    </div>
  );
};
