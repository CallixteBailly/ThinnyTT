import React, { useEffect, useState } from "react";
import { STAGE_TAGS, WORK_STAGES, type AgentType, type StageModels, type WorkStage } from "@thinnytt/shared";
import { ConsoleSelect } from "../ConsoleSelect";
import { useT } from "../../i18n";
import { AGENT_LABELS } from "../../projectUtils";

const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
const TOOLS: readonly AgentType[] = ["claude", "zcode", "hermes", "acp"];
/** The value of the option that leaves a cell as the session. */
const AS_SESSION = "";

/** A map of models sent to the daemon for a project: shown at once, kept until the props carry an answer as recent. */
export interface SentModels {
  projectId: string;
  /** The date the daemon answered, null while it has not. */
  at: string | null;
  models: StageModels;
}

/** The answer of a save of the models of the tab: the record the daemon wrote, and whether the save was the last one sent. */
export interface ModelsAnswer {
  /** The date of the record the daemon answered with. */
  at: string;
  /** The models that record holds. */
  models: StageModels;
  /** True when the save was the last one sent: only its record holds the whole pending composition. */
  fresh: boolean;
}

/**
 * The map a table shows: the one sent while the daemon answers, and after its answer until the
 * props carry a record as recent or newer; the props from the start when the sent map belongs to
 * another project. Without a date on the props, the answered map stays: there is nothing to
 * compare it against.
 */
export function modelsShown(sent: SentModels | null, projectId: string, updatedAt: string | null | undefined, models: StageModels): StageModels {
  if (!sent || sent.projectId !== projectId) return models;
  if (sent.at === null || !updatedAt) return sent.models;
  return sent.at > updatedAt ? sent.models : models;
}

/** The map after one cell changed: a model set, or the cell back to the session, for one tool and one stage. */
export function composeModels(models: StageModels, agent: AgentType, stage: WorkStage, model: string): StageModels {
  const stages = { ...(models[agent] ?? {}) };
  if (model === AS_SESSION) delete stages[stage];
  else stages[stage] = model;
  const rest = { ...models };
  if (Object.keys(stages).length > 0) rest[agent] = stages;
  else delete rest[agent];
  return rest;
}

/**
 * The map sent once the daemon answered a save of the models. A fresh answer (the last save sent)
 * alone marks a pending map: its record always holds the whole pending composition, since the
 * daemon writes before it answers. The record of an overtaken save is older than the composition,
 * so its answer marks nothing and the map stays as composed until the last save answers. An
 * answer without a pending map marks nothing either. A record that moved without an answer of the
 * tab is not this function's to read: it reaches the view through the props alone.
 */
export function modelsAnswered(sent: SentModels | null, answer: ModelsAnswer | null): SentModels | null {
  if (!sent || sent.at !== null || !answer || !answer.fresh) return sent;
  return { ...sent, at: answer.at, models: answer.models };
}

export interface StageModelsTableProps {
  /** The project the table belongs to: a map sent for another one is not kept. */
  projectId: string;
  /** The date of the record the models come from: a map answered hands back to the props once the record is as recent. */
  updatedAt: string;
  /** The last answer of a save of the models of the tab, fresh or overtaken. Null: none yet. */
  answer: ModelsAnswer | null;
  models: StageModels;
  /** The models each tool may start with. */
  catalog: Record<AgentType, string[]>;
  /** The whole map, after one cell changed. */
  onChange: (models: StageModels) => void;
}

/** The model each tool starts with for each stage on the project. A change is saved at once. */
export const StageModelsTable: React.FC<StageModelsTableProps> = ({ projectId, updatedAt, answer, models, catalog, onChange }) => {
  const t = useT();
  // The last map this table sent: shown while the record has not answered it, so a second cell
  // changed before the answer composes from the first one and nothing is lost.
  const [sent, setSent] = useState<SentModels | null>(null);
  // The pending map is marked by the answers of the tab alone, by a fresh answer alone: the
  // record of an overtaken save is older than the composition. A refetch or another writer that
  // moves the record marks nothing: a change composed here cannot be stamped with a date that
  // predates its write.
  useEffect(() => {
    setSent((current) => modelsAnswered(current, answer));
  }, [answer]);
  const shown = modelsShown(sent, projectId, updatedAt, models);
  const set = (agent: AgentType, stage: WorkStage, model: string) => {
    const next = composeModels(shown, agent, stage, model);
    setSent({ projectId, at: null, models: next });
    onChange(next);
  };
  return (
    <div className="ctx-table-wrap">
      <table className="ctx-table">
        <thead>
          <tr>
            <th scope="col">{t("contextStage")}</th>
            {TOOLS.map((agent) => (
              <th key={agent} scope="col">{AGENT_LABELS[agent]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WORK_STAGES.map((stage) => (
            <tr key={stage}>
              <th scope="row">
                {t(STAGE_KEYS[stage])} <span className="skse-desc">{STAGE_TAGS[stage]}</span>
              </th>
              {TOOLS.map((agent) => {
                const chosen = shown[agent]?.[stage] ?? AS_SESSION;
                // A model kept that the tool no longer lists stays offered: nothing chosen is lost.
                const names = catalog[agent] ?? [];
                const options = [
                  { value: AS_SESSION, label: t("contextStageAsSession") },
                  ...(chosen !== AS_SESSION && !names.includes(chosen) ? [{ value: chosen, label: chosen }] : []),
                  ...names.map((name) => ({ value: name, label: name })),
                ];
                return (
                  <td key={agent}>
                    <ConsoleSelect ariaLabel={`${t(STAGE_KEYS[stage])} ${AGENT_LABELS[agent]}`} value={chosen} options={options} onChange={(value) => set(agent, stage, value)} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
