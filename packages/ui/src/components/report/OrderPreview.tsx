import React from "react";
import { type OrderBlockName, type OrderPreview, type SkillReason, type TurnModelSource } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { IconChevron } from "../Icons";

const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
const BLOCK_KEYS = {
  specialist: "contextBlockSpecialist",
  subagent: "contextBlockSubagent",
  skills: "contextBlockSkills",
  instructions: "contextBlockInstructions",
  "business-logic": "contextBlockBusinessLogic",
  schema: "contextBlockSchema",
  memory: "contextBlockMemory",
  "computer-use": "contextBlockComputerUse",
  order: "contextBlockOrder",
  "recap-note": "contextBlockRecapNote",
} as const satisfies Record<OrderBlockName, string>;
const REASON_KEYS = {
  specialist: "contextSkillReasonSpecialist",
  session: "contextSkillReasonSession",
  project: "contextSkillReasonProject",
  named: "contextSkillReasonNamed",
  words: "contextSkillReasonWords",
} as const satisfies Record<SkillReason, string>;
const SOURCE_KEYS = {
  stage: "contextFromStage",
  specialist: "contextFromSpecialist",
  session: "contextFromSession",
  setting: "contextFromSetting",
} as const satisfies Record<TurnModelSource, string>;

/** An order as the agent will read it, as the daemon computed it. */
export const OrderPreviewView: React.FC<{ preview: OrderPreview }> = ({ preview }) => {
  const t = useT();
  return (
    <div className="ctx-preview">
      <dl className="ctx-facts">
        <dt>{t("contextStage")}</dt>
        <dd>{t(STAGE_KEYS[preview.stage])}</dd>
        <dt>{t("contextModel")}</dt>
        <dd>
          {preview.model.model ?? t("contextModelNone")}
          {preview.model.from ? ` (${t("contextModelFrom", { source: t(SOURCE_KEYS[preview.model.from]) })})` : ""}
        </dd>
        <dt>{t("contextSpecialist")}</dt>
        <dd>{preview.specialist ? `${preview.specialist.name} (${preview.specialist.domain})` : t("contextSpecialistNone")}</dd>
      </dl>
      {preview.skills.length > 0 ? (
        <>
          <h3 className="journal-subhead">{t("contextSkills")}<span className="report-count">{preview.skills.length}</span></h3>
          <ul className="skse-list">
            {preview.skills.map((skill) => (
              <li key={skill.name} className="skse-row">
                <span className="brs-name">{skill.name}</span>
                <span className="skse-state">{t(REASON_KEYS[skill.reason])}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h3 className="journal-subhead">{t("contextBlocks")}</h3>
      <ol className="ctx-blocks">
        {preview.blocks.map((block, index) => (
          <li key={`${block.name}-${index}`} className="ctx-block">
            <span>{t(BLOCK_KEYS[block.name])}</span>
            <span className="skse-state">{t(block.chars === 1 ? "contextCharsOne" : "contextCharsMany", { count: block.chars })}</span>
          </li>
        ))}
      </ol>
      <details className="ctx-prompt">
        <summary>
          <IconChevron size={14} className="ptab-chevron" />
          {t("contextPromptFull")}
        </summary>
        <pre>{preview.prompt}</pre>
      </details>
    </div>
  );
};
