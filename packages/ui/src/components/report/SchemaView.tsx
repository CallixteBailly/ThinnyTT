import React, { useMemo, useState } from "react";
import type { ProjectReportBuildView, ReportEntity } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { LayeredGraph } from "./LayeredGraph";
import { ReportTree } from "./ReportTree";

const KINDS: readonly ReportEntity["kind"][] = ["class", "interface", "type", "enum", "struct", "protocol", "table"];
const KIND_KEYS = {
  class: "reportKindClass",
  interface: "reportKindInterface",
  type: "reportKindType",
  enum: "reportKindEnum",
  struct: "reportKindStruct",
  protocol: "reportKindProtocol",
  table: "reportKindTable",
} as const;
/** Entities drawn and listed at the most: beyond, the search narrows. */
const SHOWN_MAX = 60;

/** The section Schéma: the dependencies, the stack, the tree and the entities of the report, drawn. */
export const SchemaView: React.FC<{ build: ProjectReportBuildView }> = ({ build }) => {
  const t = useT();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ReportEntity["kind"] | "all">("all");

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return build.entities.filter((entity) => (kind === "all" || entity.kind === kind) && (!needle || entity.name.toLowerCase().includes(needle))).slice(0, SHOWN_MAX);
  }, [build.entities, query, kind]);
  const shownNames = new Set(shown.map((entity) => entity.name));
  const relations = build.relations.filter((relation) => shownNames.has(relation.from) && shownNames.has(relation.to));
  // A box alone says nothing the table below does not say: the drawing keeps what is linked.
  const linked = new Set(relations.flatMap((relation) => [relation.from, relation.to]));
  const drawn = shown.filter((entity) => linked.has(entity.name));
  const mostFiles = Math.max(1, ...build.stack.languages.map((language) => language.files));
  const names = (list: readonly string[]) => list.join(", ");

  return (
    <div className="report-sections">
      <section className="journal-section" aria-labelledby="report-modules">
        <h2 id="report-modules" className="journal-head">{t("reportModulesHead")}</h2>
        {build.modules.length === 0 ? (
          <p className="journal-empty">{t("reportNoModules")}</p>
        ) : build.modules.length === 1 ? (
          <p className="journal-empty">{t("reportOneModule")}</p>
        ) : (
          <LayeredGraph
            nodes={build.modules.map((module) => ({ id: module.name, label: module.name }))}
            edges={build.edges}
            ariaLabel={t("reportModulesHead")}
            dependsOnText={(list) => t("reportDependsOn", { names: names(list) })}
            usedByText={(list) => t("reportUsedBy", { names: names(list) })}
          />
        )}
      </section>

      <section className="journal-section" aria-labelledby="report-stack">
        <h2 id="report-stack" className="journal-head">{t("reportStackHead")}</h2>
        {build.capped ? <p className="journal-empty">{t("reportCapped", { n: build.scannedFiles })}</p> : null}
        <div className="report-stack">
          <div>
            <h3 className="journal-subhead">{t("reportLanguagesHead")}</h3>
            {build.stack.languages.length === 0 ? (
              <p className="journal-empty">{t("reportNone")}</p>
            ) : (
              <ul className="stack-list">
                {build.stack.languages.map((language) => (
                  <li key={language.language} className="stack-row">
                    <span className="stack-name">{language.language}</span>
                    <span className="stack-track" aria-hidden="true">
                      <span className="stack-bar" style={{ width: `${Math.round((language.files / mostFiles) * 100)}%` }} />
                    </span>
                    <span className="stack-count">{t("reportFileCount", { n: language.files })}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {/* The head of the table names the column: no second heading above it. */}
          <div>
            {build.stack.tools.length === 0 ? (
              <>
                <h3 className="journal-subhead">{t("reportToolsHead")}</h3>
                <p className="journal-empty">{t("reportNone")}</p>
              </>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("reportToolsHead")}</th>
                    <th>{t("reportKindLabel")}</th>
                  </tr>
                </thead>
                <tbody>
                  {build.stack.tools.map((tool) => (
                    <tr key={`${tool.kind}-${tool.name}`}>
                      <td>{tool.name}</td>
                      <td>{tool.kind}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <section className="journal-section" aria-labelledby="report-tree">
        <h2 id="report-tree" className="journal-head">{t("reportTreeHead")}</h2>
        <div className="rtree-scroll">
          <ReportTree node={build.tree} />
        </div>
      </section>

      <section className="journal-section" aria-labelledby="report-entities">
        <h2 id="report-entities" className="journal-head">
          {t("reportEntitiesHead")}
          <span className="report-count">{t("reportEntitiesCount", { entities: build.entities.length, relations: build.relations.length })}</span>
        </h2>
        <div className="report-toolbar">
          <input
            type="search"
            className="report-search"
            value={query}
            placeholder={t("reportEntitySearch")}
            aria-label={t("reportEntitySearch")}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="report-filters" role="group" aria-label={t("reportEntitiesHead")}>
            <button type="button" className={`seg-btn${kind === "all" ? " is-on" : ""}`} aria-pressed={kind === "all"} onClick={() => setKind("all")}>
              {t("reportKindAll")}
            </button>
            {KINDS.map((id) => (
              <button key={id} type="button" className={`seg-btn${kind === id ? " is-on" : ""}`} aria-pressed={kind === id} onClick={() => setKind(id)}>
                {t(KIND_KEYS[id])}
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="journal-empty">{t("reportNone")}</p>
        ) : (
          <>
            {drawn.length > 0 ? (
              <LayeredGraph
                nodes={drawn.map((entity) => ({ id: entity.name, label: entity.name, sub: t(KIND_KEYS[entity.kind]) }))}
                edges={relations.map((relation) => ({ from: relation.from, to: relation.to, kind: relation.kind }))}
                direction="TB"
                ariaLabel={t("reportEntitiesHead")}
                dependsOnText={(list) => t("reportDependsOn", { names: names(list) })}
                usedByText={(list) => t("reportUsedBy", { names: names(list) })}
              />
            ) : null}
            <table className="table">
              <thead>
                <tr>
                  <th>{t("reportEntitiesHead")}</th>
                  <th>{t("reportKindLabel")}</th>
                  <th>{t("reportFileLabel")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entity) => (
                  <tr key={entity.name}>
                    <td>{entity.name}</td>
                    <td>{t(KIND_KEYS[entity.kind])}</td>
                    <td className="report-mono">{entity.file}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
};
