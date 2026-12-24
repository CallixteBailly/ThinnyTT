import React, { useCallback, useEffect, useRef, useState } from "react";
import type { AgentType, KnowledgePart, ModelsCatalogPayload, OrderPreview, ProjectContextFile, ProjectRecord, StageModels } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { useProjectRead } from "../../useProjectRead";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { ContextFiles } from "./ContextFiles";
import { InstructionsEditor, instructionsSaveError } from "./InstructionsEditor";
import { KnowledgeEditor, knowledgeDraftError } from "./KnowledgeEditor";
import { OrderPreviewView } from "./OrderPreview";
import { SectionTabs } from "./SectionTabs";
import { type ModelsAnswer, StageModelsTable } from "./StageModelsTable";

export interface ContextTabProps {
  project: ProjectRecord;
  refreshKey: number;
  /** The project as the daemon answered it after a change. */
  onProject: (project: ProjectRecord) => void;
}

/** What became of the last save of one part of the tab. */
export type SaveState = "idle" | "saving" | "saved" | { error: string };

/**
 * The five sections of the tab: what the project does, its schema, the instructions and the files
 * of the folder, the models by stage, an order as it leaves.
 */
export type ContextSection = "business" | "schema" | "instructions" | "models" | "preview";

/** What became of the last save, for each text of knowledge. */
export type KnowledgeStates = Record<KnowledgePart, SaveState>;

/** The two texts of knowledge of the project, as the tab holds them. */
export interface KnowledgeView {
  businessLogic: string;
  dataSchema: string;
  state: KnowledgeStates;
  /** A draft by the assistant waiting to be read, by text. Null: none waits. */
  draft: Record<KnowledgePart, string | null>;
  /** The texts the assistant is writing at the same time: asked for one text, then for the other. */
  drafting: Record<KnowledgePart, boolean>;
  /** Why the last draft failed, and which text it was asked for. Null when none did. */
  draftFailure: { part: KnowledgePart; message: string } | null;
  onSave: (part: KnowledgePart, text: string) => Promise<void> | void;
  onDraft: (part: KnowledgePart) => void;
  onKeepDraft: (part: KnowledgePart) => void;
  onRejectDraft: (part: KnowledgePart) => void;
}

export interface ContextTabViewProps {
  project: ProjectRecord;
  /** The section drawn. */
  section: ContextSection;
  onSection: (section: ContextSection) => void;
  /** What the project does and its schema, their saves and their drafts. */
  knowledge: KnowledgeView;
  /** What became of the last save of the instructions. */
  instructionsState: SaveState;
  /** What became of the last save of the models by stage. */
  modelsState: SaveState;
  /** The order being typed for the preview. */
  order: string;
  onOrder: (order: string) => void;
  previewRunning: boolean;
  previewError: string | null;
  preview: OrderPreview | null;
  onForesee: () => void;
  /** The models each tool may start with. Null: the catalog has not answered yet. */
  catalog: Record<AgentType, string[]> | null;
  /** The last answer of a save of the models of the tab. Null: none yet. */
  modelsAnswer: ModelsAnswer | null;
  onSaveInstructions: (text: string) => Promise<void> | void;
  onSaveModels: (models: StageModels) => void;
  /** The context files of the folder. Null: they have not been read yet. */
  files: ProjectContextFile[] | null;
  filesError: string | null;
  onReadFile: (file: ProjectContextFile) => void;
  /** The last read of a context file failed. */
  readError: boolean;
  /** A file open in the console. */
  reading: { name: string; content: string } | null;
  onCloseReading: () => void;
}

/** The tab Contexte drawn, one section at a time under five tabs: what the project does, its schema, the instructions and the files, the models by stage, an order as it leaves. It reads nothing, so a static render shows the section it is given. */
export const ContextTabView: React.FC<ContextTabViewProps> = ({
  project,
  section,
  onSection,
  knowledge,
  instructionsState,
  modelsState,
  order,
  onOrder,
  previewRunning,
  previewError,
  preview,
  onForesee,
  catalog,
  modelsAnswer,
  onSaveInstructions,
  onSaveModels,
  files,
  filesError,
  onReadFile,
  readError,
  reading,
  onCloseReading,
}) => {
  const t = useT();
  const knowledgeEditor = (part: KnowledgePart) => (
    <KnowledgeEditor
      part={part}
      text={part === "businessLogic" ? knowledge.businessLogic : knowledge.dataSchema}
      state={knowledge.state[part]}
      draft={knowledge.draft[part]}
      drafting={knowledge.drafting[part]}
      draftFailure={knowledge.draftFailure?.part === part ? knowledge.draftFailure.message : null}
      onSave={(text) => knowledge.onSave(part, text)}
      onDraft={() => knowledge.onDraft(part)}
      onKeepDraft={() => knowledge.onKeepDraft(part)}
      onRejectDraft={() => knowledge.onRejectDraft(part)}
    />
  );
  return (
    <div className="ctx">
      <SectionTabs
        label={t("contextSectionsLabel")}
        sections={[
          { id: "business", label: t("contextSubBusiness") },
          { id: "schema", label: t("contextSubSchema") },
          { id: "instructions", label: t("contextSubInstructions") },
          { id: "models", label: t("contextSubModels") },
          { id: "preview", label: t("contextSubPreview") },
        ]}
        value={section}
        onChange={onSection}
      />
      {section === "business" ? knowledgeEditor("businessLogic") : null}
      {section === "schema" ? knowledgeEditor("dataSchema") : null}
      {section === "instructions" ? (
        <>
          <InstructionsEditor instructions={project.instructions ?? ""} onChange={onSaveInstructions} state={instructionsState} />
          {files ? (
            <ContextFiles files={files} onRead={onReadFile} />
          ) : filesError ? (
            <p className="journal-empty t-error">{t("contextUnavailable")}</p>
          ) : (
            // The first read runs: the line says so rather than staying blank.
            <p className="journal-empty">{t("reportReading")}</p>
          )}
          {readError ? <p className="journal-empty t-error">{t("contextFileUnavailable")}</p> : null}
          {reading ? (
            <section className="journal-section skread" aria-labelledby="ctx-read">
              <h2 id="ctx-read" className="journal-head">
                {reading.name}
                <button type="button" className="mini-btn" onClick={onCloseReading}>
                  {t("skillsReadClose")}
                </button>
              </h2>
              <ChatMarkdown text={reading.content} className="skread-body" />
            </section>
          ) : null}
        </>
      ) : null}

      {section === "preview" ? (
        <section className="journal-section" aria-labelledby="ctx-preview">
          <h2 id="ctx-preview" className="journal-head">{t("contextPreviewHead")}</h2>
          {/* The tags that fix a stage, in the mono type: a mark to type, not a word to read */}
          <p className="skse-state ctx-tag-hint">
            {t("contextTagHintLead")}
            {ORDER_TAGS.map((tag, index) => (
              <React.Fragment key={tag}>
                {index === 0 ? " " : index === ORDER_TAGS.length - 1 ? ` ${t("contextTagHintOr")} ` : ", "}
                <code className="is-code">{tag}</code>
              </React.Fragment>
            ))}
            {" "}
            {t("contextTagHintTail")}
          </p>
          <textarea className="skse-note ctx-order" value={order} rows={2} placeholder={t("contextPreviewPlaceholder")} aria-label={t("contextPreviewHead")} onChange={(event) => onOrder(event.target.value)} />
          <div className="kcard-actions">
            <button type="button" className="btn btn-sm btn-go" disabled={!order.trim() || previewRunning} onClick={onForesee}>
              {t("contextPreviewRun")}
            </button>
          </div>
          {previewError ? <p className="journal-empty t-error">{previewError}</p> : null}
          {preview ? <OrderPreviewView preview={preview} /> : null}
        </section>
      ) : null}

      {section === "models" ? (
        <section className="journal-section" aria-labelledby="ctx-stages">
          <h2 id="ctx-stages" className="journal-head">{t("contextStageModelsHead")}</h2>
          <p className="skse-state">{t("contextStageModelsHint")}</p>
          {typeof modelsState === "object" ? <p className="journal-empty t-error">{modelsState.error}</p> : null}
          {catalog ? (
            <StageModelsTable projectId={project.id} updatedAt={project.updatedAt} answer={modelsAnswer} models={project.stageModels ?? {}} catalog={catalog} onChange={onSaveModels} />
          ) : (
            // The catalog has not answered yet (a catalog that fails answers an empty list): a read
            // in progress is not a failure.
            <p className="journal-empty">{t("reportReading")}</p>
          )}
        </section>
      ) : null}
    </div>
  );
};

const NO_MODELS: Record<AgentType, string[]> = { claude: [], zcode: [], hermes: [], acp: [], codex: [], thinny: [] };

/** The five tags that fix the stage of an order, in the order the hint names them. */
const ORDER_TAGS = ["#plan", "#impl", "#tests", "#revue", "#docs"] as const;

/** What became of one write of the tab: the record the daemon answered (even when the save was overtaken), or a refusal that only the last save shows. */
type WriteOutcome = { kind: "answered"; record: ProjectRecord; fresh: boolean } | { kind: "refused"; error: unknown; fresh: boolean };

/** The tab Contexte: what the project does and its schema, the instructions of the project, an order as it leaves, the model by stage, the context files. */
export const ContextTab: React.FC<ContextTabProps> = ({ project, refreshKey, onProject }) => {
  const t = useT();
  const lang = useLang();
  // The tab opens on what the project does: the first thing to read of a project, before how to work in it.
  const [section, setSection] = useState<ContextSection>("business");
  const [instructionsState, setInstructionsState] = useState<SaveState>("idle");
  const [modelsState, setModelsState] = useState<SaveState>("idle");
  const [knowledgeState, setKnowledgeState] = useState<KnowledgeStates>({ businessLogic: "idle", dataSchema: "idle" });
  const [draft, setDraft] = useState<Record<KnowledgePart, string | null>>({ businessLogic: null, dataSchema: null });
  const [drafting, setDrafting] = useState<Record<KnowledgePart, boolean>>({ businessLogic: false, dataSchema: false });
  const [draftFailure, setDraftFailure] = useState<{ part: KnowledgePart; message: string } | null>(null);
  const [modelsAnswer, setModelsAnswer] = useState<ModelsAnswer | null>(null);
  const [order, setOrder] = useState("");
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewState, setPreviewState] = useState<"idle" | "running" | { error: string }>("idle");
  const [catalog, setCatalog] = useState<Record<AgentType, string[]> | null>(null);
  const [reading, setReading] = useState<{ name: string; content: string } | null>(null);
  const [readError, setReadError] = useState(false);
  const readFiles = useCallback((id: string) => api.getProjectContextFiles(id).then((res) => res.files), []);
  const files = useProjectRead(project.id, refreshKey, readFiles, { minIntervalMs: 30_000 });

  // The models each tool may start with: read once when the tab opens.
  useEffect(() => {
    let live = true;
    api
      .getModelsCatalog()
      .then((payload: ModelsCatalogPayload) => {
        if (live) setCatalog(payload.agents);
      })
      .catch(() => {
        if (live) setCatalog(NO_MODELS);
      });
    return () => {
      live = false;
    };
  }, []);

  // One path of save for both writes: they go through the same PATCH of a project and answer the
  // same shape, so one counter orders them. Only the answer of the last save sent may replace the
  // record or name a failure: the last save composed from everything shown, so it carries every
  // change, and an older answer would bring an older record back (and the field of the
  // instructions with it). The word of a save that runs belongs to its request, so it stops
  // either way; only the record and the failure stay silent on a superseded answer. The record of
  // an overtaken save is resolved all the same: the answer of the save of the models is what
  // marks the pending map of the table, from its own date, never from the props.
  const saves = useRef(0);
  const write = useCallback(
    async (patch: { instructions?: string; stageModels?: StageModels; businessLogic?: string; dataSchema?: string }): Promise<WriteOutcome> => {
      const mine = ++saves.current;
      try {
        const res = await api.updateProject(project.id, patch);
        const fresh = mine === saves.current;
        if (fresh) onProject(res.project);
        return { kind: "answered", record: res.project, fresh };
      } catch (err) {
        return { kind: "refused", error: err, fresh: mine === saves.current };
      }
    },
    [project.id, onProject],
  );

  const saveInstructions = async (text: string) => {
    setInstructionsState("saving");
    const outcome = await write({ instructions: text });
    if (outcome.kind === "answered") setInstructionsState(outcome.fresh ? "saved" : "idle");
    // A refusal of the daemon is said in the words of the console; any other failure says what it was.
    else setInstructionsState(outcome.fresh ? { error: instructionsSaveError(outcome.error, t("contextInstructionsRefused")) } : "idle");
  };
  const saveModels = (models: StageModels) => {
    setModelsState("saving");
    write({ stageModels: models }).then((outcome) => {
      if (outcome.kind === "answered") {
        // The answer travels with its freshness: the pure rule of the table marks a pending map
        // from a fresh answer alone, the only one whose record holds the whole composition. An
        // overtaken answer marks nothing here, and, as in write(), it never reaches the record
        // and never names a failure.
        setModelsAnswer({ at: outcome.record.updatedAt, models: outcome.record.stageModels ?? {}, fresh: outcome.fresh });
        setModelsState(outcome.fresh ? "saved" : "idle");
      } else {
        setModelsState(outcome.fresh ? { error: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) } : "idle");
      }
    });
  };
  const saveKnowledge = async (part: KnowledgePart, text: string) => {
    // A failure of the draft ends once a text of this part is saved: the owner wrote it himself.
    setDraftFailure((current) => (current?.part === part ? null : current));
    setKnowledgeState((current) => ({ ...current, [part]: "saving" }));
    const outcome = await write({ [part]: text });
    // A refusal of the daemon is said in the words of the console; any other failure says what it was.
    if (outcome.kind === "answered") setKnowledgeState((current) => ({ ...current, [part]: outcome.fresh ? "saved" : "idle" }));
    else setKnowledgeState((current) => ({ ...current, [part]: outcome.fresh ? { error: instructionsSaveError(outcome.error, t("contextKnowledgeRefused")) } : "idle" }));
  };
  // A draft is asked, never kept by itself: it waits to be read, and the owner keeps it or not.
  // Each text is asked for apart: one may still be written while the other is asked for.
  const askDraft = (part: KnowledgePart) => {
    setDrafting((current) => ({ ...current, [part]: true }));
    setDraftFailure(null);
    api.draftProjectKnowledge(project.id, part, lang).then(
      (res) => {
        setDraft((current) => ({ ...current, [part]: res.text }));
        setDrafting((current) => ({ ...current, [part]: false }));
        // A refusal of an earlier save of this text is history once a draft of it lands to be read.
        setKnowledgeState((current) => ({ ...current, [part]: typeof current[part] === "object" ? "idle" : current[part] }));
      },
      (err) => {
        setDrafting((current) => ({ ...current, [part]: false }));
        setDraftFailure({
          part,
          message: knowledgeDraftError(err, {
            noModel: t("contextDraftNoModel"),
            unanswered: t("contextDraftUnanswered"),
            failed: t("contextDraftFailed"),
            colon: labelColon(lang),
          }),
        });
      },
    );
  };
  const keepDraft = (part: KnowledgePart) => {
    const text = draft[part];
    if (text === null) return;
    // The editor has just put the draft into its field: it is saved from there, and it stays there
    // to be corrected if the daemon refuses it.
    setDraft((current) => ({ ...current, [part]: null }));
    void saveKnowledge(part, text);
  };
  const rejectDraft = (part: KnowledgePart) => setDraft((current) => ({ ...current, [part]: null }));
  const foresee = () => {
    setPreviewState("running");
    api.previewOrder(project.id, { order, agentType: project.defaultAgent }).then(
      (res) => {
        setPreview(res);
        setPreviewState("idle");
      },
      (err) => setPreviewState({ error: err instanceof Error ? err.message : String(err) }),
    );
  };
  const read = (file: ProjectContextFile) => {
    api.readProjectContextFile(project.id, file.name).then(
      (res) => {
        setReading(res.file);
        setReadError(false);
      },
      () => {
        setReading(null);
        setReadError(true);
      },
    );
  };

  return (
    <ContextTabView
      project={project}
      section={section}
      onSection={setSection}
      knowledge={{
        businessLogic: project.businessLogic ?? "",
        dataSchema: project.dataSchema ?? "",
        state: knowledgeState,
        draft,
        drafting,
        draftFailure,
        onSave: saveKnowledge,
        onDraft: askDraft,
        onKeepDraft: keepDraft,
        onRejectDraft: rejectDraft,
      }}
      instructionsState={instructionsState}
      modelsState={modelsState}
      order={order}
      onOrder={setOrder}
      previewRunning={previewState === "running"}
      previewError={typeof previewState === "object" ? previewState.error : null}
      preview={preview}
      onForesee={foresee}
      catalog={catalog}
      modelsAnswer={modelsAnswer}
      onSaveInstructions={saveInstructions}
      onSaveModels={saveModels}
      files={files.data}
      filesError={files.error}
      onReadFile={read}
      readError={readError}
      reading={reading}
      onCloseReading={() => setReading(null)}
    />
  );
};
