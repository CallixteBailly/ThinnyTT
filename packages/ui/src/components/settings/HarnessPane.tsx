import React, { useEffect, useRef, useState } from "react";
import type { HarnessInventory, HarnessItem, HarnessKind, HarnessTool, HarnessFile, ProjectRecord } from "@thinnytt/shared";
import { api } from "../../api";
import { useT, useLang, type TKey } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import {
  HARNESS_KINDS,
  HARNESS_ROWS_MAX,
  HARNESS_SCOPE_PLUGINS,
  HARNESS_TOOLS,
  filterHarnessItems,
  laneFilter,
  type HarnessFilter,
} from "../../harness";
import { HarnessReader } from "../HarnessReader";
import { useStr } from "./primitives";

/**
 * The page Inventaire: every skill, definition of a subagent, hook, command, plugin and MCP
 * server that Claude Code, ZCode, Hermes, the shared folder, a project and ThinnyTT itself
 * declare. The pane keeps the state and the calls of the daemon; what is drawn is the view
 * below, fed with what the daemon answered, so a test renders the drawing without faking the api.
 */

/** Why a line is said above the list: the inventory could not be read, or a file left it. */
export type HarnessFailure = "inventory" | "gone";

export interface HarnessViewProps {
  inventory: HarnessInventory;
  filter: HarnessFilter;
  /** The projects the scope filter offers; the one chosen, null for the account. */
  projects: readonly ProjectRecord[];
  project: ProjectRecord | null;
  /** The file the reader holds open, null when the list alone is drawn. */
  file: HarnessFile | null;
  failure: HarnessFailure | null;
  /** The clock the date of the reading is said against. */
  nowMs: number;
  onFilter: (patch: Partial<HarnessFilter>) => void;
  /** Changes the lane: the account, a project by its id, or the plugins. */
  onScope: (choice: string) => void;
  onRefresh: () => void;
  onRead: (item: HarnessItem) => void;
  onFileClose: () => void;
}

const KIND_KEYS: Record<HarnessKind, TKey> = {
  skill: "inventoryKindSkill",
  subagent: "inventoryKindSubagent",
  hook: "inventoryKindHook",
  command: "inventoryKindCommand",
  plugin: "inventoryKindPlugin",
  mcp: "inventoryKindMcp",
};

const TOOL_LABELS: Record<HarnessTool, string> = {
  claude: "Claude Code",
  zcode: "ZCode",
  hermes: "Hermes",
  thinnytt: "ThinnyTT",
};

/**
 * What a row opens: a file the daemon serves. The settings of a server or of a plugin are never
 * read, and a marketplace is a folder, not a file.
 */
function harnessCanRead(item: HarnessItem): boolean {
  if (!item.path) return false;
  if (item.kind === "plugin" || item.kind === "mcp") return false;
  return item.detail?.marketplace !== true;
}

/** The drawing of the page, without any call of its own. */
export const HarnessView: React.FC<HarnessViewProps> = ({
  inventory,
  filter,
  projects,
  project,
  file,
  failure,
  nowMs,
  onFilter,
  onScope,
  onRefresh,
  onRead,
  onFileClose,
}) => {
  const t = useT();
  const lang = useLang();
  const rows = filterHarnessItems(inventory.items, filter);
  const shown = rows.slice(0, HARNESS_ROWS_MAX);
  const more = rows.length - shown.length;
  const choice =
    filter.scope === "plugin" ? HARNESS_SCOPE_PLUGINS : project ? project.id : "account";

  return (
    <>
      {failure === "inventory" && <p className="harness-failure t-error">{t("inventoryFailure")}</p>}
      {failure === "gone" && <p className="harness-gone">{t("inventoryFileGone")}</p>}
      {file && <HarnessReader file={file} onClose={onFileClose} />}
      <div className="harness-head">
        {HARNESS_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={`filter${filter.kind === kind ? " is-on" : ""}`}
            onClick={() => onFilter({ kind: filter.kind === kind ? "all" : kind })}
          >
            {`${t(KIND_KEYS[kind])} ${inventory.counts[kind] ?? 0}`}
          </button>
        ))}
        <select
          className="field"
          aria-label={t("inventoryTool")}
          value={filter.tool}
          onChange={(event) => onFilter({ tool: event.target.value as HarnessFilter["tool"] })}
        >
          <option value="all">{t("inventoryToolAll")}</option>
          {HARNESS_TOOLS.map((tool) => (
            <option key={tool} value={tool}>
              {TOOL_LABELS[tool]}
            </option>
          ))}
        </select>
        <select
          className="field"
          aria-label={t("inventoryScope")}
          value={choice}
          onChange={(event) => onScope(event.target.value)}
        >
          <option value="account">{t("inventoryScopeAccount")}</option>
          {projects.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
          <option value={HARNESS_SCOPE_PLUGINS}>{t("inventoryScopePlugins")}</option>
        </select>
        <input
          className="field"
          type="search"
          aria-label={t("inventorySearch")}
          placeholder={t("inventorySearch")}
          value={filter.query}
          onChange={(event) => onFilter({ query: event.target.value })}
        />
        <button type="button" className="mini-btn" onClick={onRefresh}>
          {t("inventoryRefresh")}
        </button>
        <span className="harness-readat">
          {t("inventoryReadAt", { when: formatRelativeTime(inventory.generatedAt, lang, nowMs) })}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="harness-empty">{t("inventoryEmpty")}</p>
      ) : (
        <ul className="harness-list">
          {shown.map((item) => (
            <li key={`${item.kind}:${item.path || item.name}`} className="harness-row">
              <span className="harness-kind">{t(KIND_KEYS[item.kind])}</span>
              {/* The name of a hook is an event or a command: it reads as what is typed. */}
              <span className={`harness-name${item.kind === "hook" ? " is-code" : ""}`}>{item.name}</span>
              <span className="harness-tools">
                {item.tools.map((tool) => TOOL_LABELS[tool]).join(" · ")}
              </span>
              <span className={`harness-desc${item.kind === "hook" ? " is-code" : ""}`} title={item.description}>
                {item.description}
              </span>
              {harnessCanRead(item) && (
                <button type="button" className="mini-btn" onClick={() => onRead(item)}>
                  {t("inventoryRead")}
                </button>
              )}
            </li>
          ))}
          {more > 0 && <li className="harness-more">{t("inventoryMore", { count: more })}</li>}
        </ul>
      )}
      {inventory.warnings.length > 0 && (
        <div className="harness-warnings">
          <p>
            {t(inventory.warnings.length === 1 ? "inventoryWarningOne" : "inventoryWarningMany", {
              count: inventory.warnings.length,
            })}
          </p>
          <ul>
            {inventory.warnings.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
};

/** The page: the state, the calls of the daemon in effects alone, and the drawing. */
export const HarnessPane: React.FC<{ projects: readonly ProjectRecord[] }> = ({ projects }) => {
  const t = useT();
  const s = useStr();
  // The lane of the scope: the account, the id of a project, or the plugins.
  const [choice, setChoice] = useState<string>("account");
  const [filter, setFilter] = useState<HarnessFilter>({ kind: "all", tool: "all", scope: "account", query: "" });
  const [inventory, setInventory] = useState<HarnessInventory | null>(null);
  const [file, setFile] = useState<HarnessFile | null>(null);
  const [failure, setFailure] = useState<HarnessFailure | null>(null);
  // When the reading came back, so the date of the reading says "à l'instant" once, then ages.
  const [nowMs, setNowMs] = useState(() => Date.now());
  // The request the answers in flight belong to: one taken at each change of lane or each new
  // call, so an answer that comes back late is dropped instead of drawing what is no longer shown.
  const ticket = useRef(0);

  const project =
    choice === "account" || choice === HARNESS_SCOPE_PLUGINS
      ? null
      : (projects.find((one) => one.id === choice) ?? null);
  // A project chosen, then removed from the console, falls back to the account.
  const scope: HarnessFilter["scope"] =
    choice === HARNESS_SCOPE_PLUGINS ? "plugin" : project ? "project" : "account";
  // The plugins ride on the inventory of the account: only the lane of the scope changes.
  const projectId = project?.id ?? null;

  useEffect(() => {
    let active = true;
    const mine = ++ticket.current;
    setInventory(null);
    setFile(null);
    setFailure(null);
    api.getHarness(projectId).then(
      (res) => {
        if (!active || ticket.current !== mine) return;
        setInventory(res.inventory);
        setNowMs(Date.now());
      },
      () => {
        if (active && ticket.current === mine) setFailure("inventory");
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, scope]);

  /** Reads the inventory again now, on the lane the page shows. */
  const refresh = () => {
    const mine = ++ticket.current;
    api.refreshHarness(projectId).then(
      (res) => {
        if (ticket.current !== mine) return;
        setInventory(res.inventory);
        setFailure(null);
        setNowMs(Date.now());
      },
      () => {
        if (ticket.current === mine) setFailure("inventory");
      },
    );
  };

  /** Opens the file of a row; one the inventory no longer holds is said by its own word. */
  const read = (target: HarnessItem) => {
    const mine = ++ticket.current;
    setFailure(null);
    api.readHarnessFile(target.path).then(
      (res) => {
        if (ticket.current !== mine) return;
        setFile(res.file);
      },
      (err: unknown) => {
        if (ticket.current !== mine) return;
        const status = err instanceof Error ? (err as Error & { status?: number }).status : undefined;
        setFailure(status === 404 ? "gone" : "inventory");
      },
    );
  };

  const changeScope = (next: string) => {
    setChoice(next);
    // The lane is written into the filter, or the plugins lane would draw the account again.
    setFilter((prev) => laneFilter(prev, next));
    setFile(null);
    setFailure(null);
  };

  return (
    <div className="settings-column">
      {inventory === null ? (
        failure === "inventory" ? (
          <p className="harness-failure t-error">{t("inventoryFailure")}</p>
        ) : (
          <p className="harness-reading">{s("reading")}</p>
        )
      ) : (
        <HarnessView
          inventory={inventory}
          filter={filter}
          projects={projects}
          project={project}
          file={file}
          failure={failure}
          nowMs={nowMs}
          onFilter={(patch) => setFilter((prev) => ({ ...prev, ...patch }))}
          onScope={changeScope}
          onRefresh={refresh}
          onRead={read}
          onFileClose={() => setFile(null)}
        />
      )}
    </div>
  );
};
