import React, { useEffect, useMemo, useState } from "react";
import type {
  AssistantFact,
  AssistantRule,
  LearnedSkill,
  MemoryArea,
  MemoryStage,
  RuleCategory,
  ThinnySettings,
} from "@thinnytt/shared";
import { api, type MemoryImportProjects } from "../api";
import { labelColon, type UiLang } from "../i18n";
import { ntr, RULE_PRESETS, type NodKey } from "../nodStrings";
import { IconCheck, IconClose, IconCopy, IconSearch } from "./Icons";
import { IconDownload, IconEdit, IconMoon, IconRotate, IconUpload } from "./NodIcons";
import { formatDay } from "./chat/transcript";

export interface MemoryRulesPanelProps {
  lang: UiLang;
  facts: readonly AssistantFact[];
  rules: readonly AssistantRule[];
  learnedSkills: readonly LearnedSkill[];
  settings: ThinnySettings;
  importPrompt: string;
  onAddFact: (input: { text: string; area: MemoryArea; expiresAt?: string | null }) => Promise<void>;
  onUpdateFact: (
    id: string,
    patch: { text?: string; area?: MemoryArea; stage?: MemoryStage; expiresAt?: string | null },
  ) => Promise<void>;
  onDeleteFact: (id: string) => Promise<void>;
  onImportFacts: (
    rawText: string,
  ) => Promise<{ added: number; skipped: number; kept?: number; projects?: MemoryImportProjects }>;
  onExportMarkdown: () => Promise<void>;
  onUpdateSettings: (patch: Partial<ThinnySettings>) => Promise<void>;
  onAddRule: (input: { text: string; category: RuleCategory }) => Promise<void>;
  onToggleRule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  onSaveLearnedSkill: (input: { id?: string; name: string; description: string; body: string; note?: string }) => Promise<void>;
  onRollbackLearnedSkill: (id: string, version: number) => Promise<void>;
  onDeleteLearnedSkill: (id: string) => Promise<void>;
  onJumpToChat?: (messageId?: string | null) => void;
}

type PanelTab = "facts" | "rules" | "skills";
type StageFilter = "all" | MemoryStage;

const AREAS: readonly MemoryArea[] = ["about", "preferences", "people", "routines", "lessons"];
const AREA_KEYS: Record<MemoryArea, NodKey> = {
  about: "memoryAreaAbout",
  preferences: "memoryAreaPreferences",
  people: "memoryAreaPeople",
  routines: "memoryAreaRoutines",
  lessons: "memoryAreaLessons",
};
const STAGE_KEYS: Record<MemoryStage, NodKey> = {
  stated: "memoryStageStated",
  observed: "memoryStageObserved",
  tentative: "memoryStageTentative",
  archived: "memoryStageArchived",
};
const RULE_CAT_KEYS: Record<RuleCategory, NodKey> = {
  approval: "rulesCategoryApproval",
  autonomy: "rulesCategoryAutonomy",
  preference: "rulesCategoryPreference",
};

/** The names of the projects as a list that reads well: the first five, then how many more there are. */
function projectList(lang: UiLang, names: readonly string[]): string {
  const shown = names.slice(0, 5);
  if (names.length > shown.length) {
    return `${shown.join(", ")} ${ntr(lang, "memoryImportMoreNames", { n: names.length - shown.length })}`;
  }
  const last = shown[shown.length - 1] ?? "";
  return shown.length <= 1 ? last : `${shown.slice(0, -1).join(", ")} ${lang === "fr" ? "et" : "and"} ${last}`;
}

/** What an import of the memory did, in one line: the notes of the user, then those of the projects. */
export function memoryImportNote(
  lang: UiLang,
  result: { added: number; skipped: number; kept?: number; projects?: MemoryImportProjects },
): string {
  // Each count takes the plural it calls for: 1 ajouté, 2 ajoutés.
  const added = ntr(lang, result.added === 1 ? "memoryImportAddedOne" : "memoryImportAddedMany", { n: result.added });
  const skipped = ntr(lang, result.skipped === 1 ? "memoryImportSkippedOne" : "memoryImportSkippedMany", {
    n: result.skipped,
  });
  const parts = [`${added}, ${skipped}.`];
  // An export imported again into the base it came from says so, instead of counting its notes again.
  if (result.kept) parts.push(ntr(lang, "memoryImportKept", { count: result.kept }));
  const restored = result.projects?.restored ?? [];
  const unknown = result.projects?.unknown ?? [];
  if (restored.length > 0) {
    const notes = restored.reduce((sum, project) => sum + project.added, 0);
    parts.push(
      ntr(lang, notes > 1 ? "memoryImportProjectNotesMany" : "memoryImportProjectNotes", {
        notes,
        names: projectList(lang, restored.map((project) => project.name)),
      }),
    );
  }
  if (unknown.length > 0) {
    const notes = unknown.reduce((sum, project) => sum + project.notes, 0);
    parts.push(
      ntr(lang, notes > 1 ? "memoryImportOrphanNotesMany" : "memoryImportOrphanNotes", {
        notes,
        names: projectList(lang, unknown.map((project) => project.name)),
      }),
    );
  }
  return parts.join(" ");
}

/**
 * Nod-inspired Memory, Trust Rules, Quiet Hours, and Versioned Learned Skills workspace.
 */
export const MemoryRulesPanel: React.FC<MemoryRulesPanelProps> = ({
  lang,
  facts,
  rules,
  learnedSkills,
  settings,
  importPrompt,
  onAddFact,
  onUpdateFact,
  onDeleteFact,
  onImportFacts,
  onExportMarkdown,
  onUpdateSettings,
  onAddRule,
  onToggleRule,
  onDeleteRule,
  onSaveLearnedSkill,
  onRollbackLearnedSkill,
  onDeleteLearnedSkill,
  onJumpToChat,
}) => {
  const [tab, setTab] = useState<PanelTab>("facts");
  const [stageFilter, setStageFilter] = useState<StageFilter>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusNote, setStatusNote] = useState("");

  const [factDraft, setFactDraft] = useState("");
  const [factArea, setFactArea] = useState<MemoryArea>("about");
  const [factExpiry, setFactExpiry] = useState("");

  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [editFactText, setEditFactText] = useState("");
  const [editFactArea, setEditFactArea] = useState<MemoryArea>("about");
  const [editFactExpiry, setEditFactExpiry] = useState("");

  const [importOpen, setImportOpen] = useState(false);
  const [importDraft, setImportDraft] = useState("");
  const [promptCopied, setPromptCopied] = useState(false);

  const [standingDraft, setStandingDraft] = useState(settings.standingInstruction ?? "");
  const [writingStyleDraft, setWritingStyleDraft] = useState(settings.writingStyle ?? "");
  const [ruleText, setRuleText] = useState("");

  useEffect(() => {
    setStandingDraft(settings.standingInstruction ?? "");
  }, [settings.standingInstruction]);

  useEffect(() => {
    setWritingStyleDraft(settings.writingStyle ?? "");
  }, [settings.writingStyle]);
  const [ruleCategory, setRuleCategory] = useState<RuleCategory>("approval");

  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillBody, setSkillBody] = useState("");
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [editSkillDesc, setEditSkillDesc] = useState("");
  const [editSkillBody, setEditSkillBody] = useState("");

  const stageCounts = useMemo(() => {
    const counts = { all: 0, stated: 0, observed: 0, tentative: 0, archived: 0 };
    for (const fact of facts) {
      const stage = fact.stage ?? (fact.source === "user" ? "stated" : "observed");
      counts[stage] += 1;
      if (stage !== "archived") counts.all += 1;
    }
    return counts;
  }, [facts]);

  const filteredFacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return facts.filter((fact) => {
      const stage = fact.stage ?? (fact.source === "user" ? "stated" : "observed");
      if (stageFilter === "all" && stage === "archived") return false;
      if (stageFilter !== "all" && stage !== stageFilter) return false;
      if (q && !fact.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [facts, stageFilter, query]);

  const runAction = async (work: () => Promise<void>, done?: string) => {
    setBusy(true);
    setStatusNote("");
    try {
      await work();
      if (done) setStatusNote(done);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : lang === "fr" ? "Échec de l'opération." : "Operation failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddFact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factDraft.trim()) return;
    await runAction(async () => {
      await onAddFact({
        text: factDraft.trim(),
        area: factArea,
        expiresAt: factExpiry ? new Date(`${factExpiry}T23:59:59.000Z`).toISOString() : null,
      });
      setFactDraft("");
      setFactExpiry("");
    });
  };

  const startEditFact = (fact: AssistantFact) => {
    setEditingFactId(fact.id);
    setEditFactText(fact.text);
    setEditFactArea(fact.area ?? "about");
    setEditFactExpiry(fact.expiresAt ? fact.expiresAt.slice(0, 10) : "");
  };

  const saveEditFact = async (factId: string) => {
    if (!editFactText.trim()) return;
    await runAction(async () => {
      await onUpdateFact(factId, {
        text: editFactText.trim(),
        area: editFactArea,
        expiresAt: editFactExpiry ? new Date(`${editFactExpiry}T23:59:59.000Z`).toISOString() : null,
      });
      setEditingFactId(null);
    });
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importDraft.trim()) return;
    await runAction(async () => {
      const res = await onImportFacts(importDraft);
      setImportDraft("");
      setImportOpen(false);
      setStatusNote(memoryImportNote(lang, res));
    });
  };

  const copyImportPrompt = async () => {
    try {
      await navigator.clipboard.writeText(importPrompt);
      setPromptCopied(true);
      window.setTimeout(() => setPromptCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in test environments
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleText.trim()) return;
    await runAction(async () => {
      await onAddRule({ text: ruleText.trim(), category: ruleCategory });
      setRuleText("");
    });
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim() || !skillBody.trim()) return;
    await runAction(async () => {
      await onSaveLearnedSkill({
        name: skillName.trim(),
        description: skillDesc.trim(),
        body: skillBody.trim(),
      });
      setSkillName("");
      setSkillDesc("");
      setSkillBody("");
    });
  };

  return (
    <div className="nod-page">
      <div className="nod-page-bar">
        <div className="seg" role="tablist" aria-label={ntr(lang, "memoryTitle")}>
          {(
            [
              ["facts", ntr(lang, "memoryTabFacts"), stageCounts.all],
              ["rules", ntr(lang, "memoryTabRules"), rules.filter((r) => r.enabled).length],
              ["skills", ntr(lang, "memoryTabSkills"), learnedSkills.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`seg-btn${tab === id ? " is-on" : ""}`}
              onClick={() => setTab(id)}
            >
              {label} ({count})
            </button>
          ))}
        </div>

        <div className="nod-page-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setImportOpen((v) => !v)}
          >
            <IconUpload size={14} />
            <span>{ntr(lang, "memoryImportBtn")}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void onExportMarkdown()}
          >
            <IconDownload size={14} />
            <span>{ntr(lang, "memoryExportBtn")}</span>
          </button>
        </div>
      </div>

      {statusNote && (
        <p className="nod-status-note" role="status">
          {statusNote}
        </p>
      )}

      {importOpen && (
        <section className="nod-import-box" aria-label={ntr(lang, "memoryImportTitle")}>
          <div className="nod-import-head">
            <b>{ntr(lang, "memoryImportTitle")}</b>
            <button
              type="button"
              className="mini-btn"
              aria-label={lang === "fr" ? "Fermer" : "Close"}
              onClick={() => setImportOpen(false)}
            >
              <IconClose size={14} />
            </button>
          </div>
          <p className="field-hint">{ntr(lang, "memoryImportStep1")}</p>
          <div className="nod-import-prompt">
            <pre>{importPrompt}</pre>
            <button type="button" className="btn btn-sm" onClick={() => void copyImportPrompt()}>
              {promptCopied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              <span>{ntr(lang, promptCopied ? "memoryImportCopied" : "memoryImportCopyPrompt")}</span>
            </button>
          </div>
          <form onSubmit={handleImportSubmit} className="nod-import-form">
            <label className="field-hint" htmlFor="nod-import-textarea">
              {ntr(lang, "memoryImportStep2")}
            </label>
            <textarea
              id="nod-import-textarea"
              className="field nod-textarea"
              rows={5}
              value={importDraft}
              placeholder={ntr(lang, "memoryImportPlaceholder")}
              onChange={(e) => setImportDraft(e.target.value)}
            />
            <div className="nod-limit-actions">
              <button
                type="submit"
                className="btn btn-go btn-sm"
                disabled={busy || !importDraft.trim()}
              >
                {ntr(lang, "memoryImportSubmit")}
              </button>
            </div>
          </form>
          <p className="field-hint">{ntr(lang, "memoryImportRestore")}</p>
        </section>
      )}

      {tab === "facts" && (
        <div className="nod-stack">
          <form className="nod-add-row" onSubmit={handleAddFact}>
            <input
              className="field"
              type="text"
              maxLength={200}
              value={factDraft}
              placeholder={lang === "fr" ? "Ajouter un souvenir…" : "Add a memory…"}
              onChange={(e) => setFactDraft(e.target.value)}
            />
            <select
              className="field nod-select"
              value={factArea}
              aria-label={lang === "fr" ? "Catégorie" : "Area"}
              onChange={(e) => setFactArea(e.target.value as MemoryArea)}
            >
              {AREAS.map((area) => (
                <option key={area} value={area}>
                  {ntr(lang, AREA_KEYS[area])}
                </option>
              ))}
            </select>
            <input
              className="field nod-date"
              type="date"
              value={factExpiry}
              aria-label={ntr(lang, "memoryExpiryLabel")}
              title={ntr(lang, "memoryExpiryLabel")}
              onChange={(e) => setFactExpiry(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-go btn-sm"
              disabled={busy || !factDraft.trim()}
            >
              {lang === "fr" ? "Retenir" : "Remember"}
            </button>
          </form>

          <div className="nod-filter-bar">
            <div className="deck-filters" role="group" aria-label={ntr(lang, "memoryTabFacts")}>
              {(
                [
                  ["all", ntr(lang, "memoryStageAll"), stageCounts.all],
                  ["stated", ntr(lang, "memoryStageStated"), stageCounts.stated],
                  ["observed", ntr(lang, "memoryStageObserved"), stageCounts.observed],
                  ["tentative", ntr(lang, "memoryStageTentative"), stageCounts.tentative],
                  ["archived", ntr(lang, "memoryStageArchived"), stageCounts.archived],
                ] as const
              ).map(([stage, label, count]) => (
                <button
                  key={stage}
                  type="button"
                  className={`filter${stageFilter === stage ? " is-on" : ""}`}
              aria-pressed={stageFilter === stage}
              onClick={() => setStageFilter(stage)}
            >
              {label}
              {/* The count is written as the tabs write theirs: one way of counting on a page */}
              <em> ({count})</em>
            </button>
              ))}
            </div>

            <div className="nod-inline-search">
              <IconSearch size={16} />
              <input
                type="search"
                className="nod-inline-search-input"
                value={query}
                placeholder={ntr(lang, "memorySearchPlaceholder")}
                aria-label={ntr(lang, "memorySearchPlaceholder")}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {filteredFacts.length === 0 ? (
            <p className="field-hint">
              {lang === "fr" ? "Aucun souvenir dans ce filtre." : "No memories match this filter."}
            </p>
          ) : (
            <ul className="nod-card-list">
              {filteredFacts.map((fact) => {
                const area = fact.area ?? "about";
                const stage = fact.stage ?? (fact.source === "user" ? "stated" : "observed");
                const isEditing = editingFactId === fact.id;
                return (
                  <li key={fact.id} className="nod-item-card">
                    {isEditing ? (
                      <div className="nod-edit-inline">
                        <input
                          className="field"
                          value={editFactText}
                          maxLength={200}
                          onChange={(e) => setEditFactText(e.target.value)}
                        />
                        <div className="nod-edit-inline-row">
                          <select
                            className="field nod-select"
                            value={editFactArea}
                            onChange={(e) => setEditFactArea(e.target.value as MemoryArea)}
                          >
                            {AREAS.map((a) => (
                              <option key={a} value={a}>
                                {ntr(lang, AREA_KEYS[a])}
                              </option>
                            ))}
                          </select>
                          <input
                            className="field nod-date"
                            type="date"
                            value={editFactExpiry}
                            onChange={(e) => setEditFactExpiry(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-go btn-sm"
                            disabled={busy}
                            onClick={() => void saveEditFact(fact.id)}
                          >
                            {lang === "fr" ? "Enregistrer" : "Save"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setEditingFactId(null)}
                          >
                            {lang === "fr" ? "Annuler" : "Cancel"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="nod-item-main">
                          <p className="nod-item-text">{fact.text}</p>
                          <div className="nod-item-meta">
                            <span className="nod-chip">{ntr(lang, AREA_KEYS[area])}</span>
                            <span className="nod-chip">{ntr(lang, STAGE_KEYS[stage])}</span>
                            <span>{formatDay(fact.updatedAt, lang)}</span>
                            {(fact.mentionCount ?? 1) > 1 && (
                              <span>{ntr(lang, "memoryMentions", { n: fact.mentionCount ?? 1 })}</span>
                            )}
                            {fact.expiresAt && (
                              <span>
                                {ntr(lang, "memoryExpiresOn", { date: formatDay(fact.expiresAt, lang) })}
                              </span>
                            )}
                          </div>
                          {fact.sourceExcerpt && (
                            <div className="nod-fact-source">
                              <span>
                                {ntr(lang, "memorySourceLabel")}
                                {labelColon(lang)}
                                {"« "}
                                {fact.sourceExcerpt}
                                {" »"}
                              </span>
                              {fact.sourceMessageId && onJumpToChat && (
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() => onJumpToChat(fact.sourceMessageId)}
                                >
                                  {ntr(lang, "memoryViewChat")}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="nod-item-actions">
                          {stage !== "stated" && stage !== "archived" && (
                            <button
                              type="button"
                              className="mini-btn"
                              disabled={busy}
                              onClick={() =>
                                void runAction(() => onUpdateFact(fact.id, { stage: "stated" }))
                              }
                            >
                              {ntr(lang, "memoryConfirmBtn")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="mini-btn"
                            disabled={busy}
                            onClick={() => startEditFact(fact)}
                          >
                            {ntr(lang, "memoryEditBtn")}
                          </button>
                          {stage === "archived" ? (
                            <button
                              type="button"
                              className="mini-btn"
                              disabled={busy}
                              onClick={() =>
                                void runAction(() => onUpdateFact(fact.id, { stage: "stated" }))
                              }
                            >
                              {ntr(lang, "memoryRestoreBtn")}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="mini-btn"
                              disabled={busy}
                              onClick={() =>
                                void runAction(() => onUpdateFact(fact.id, { stage: "archived" }))
                              }
                            >
                              {ntr(lang, "memoryArchiveBtn")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="mini-btn"
                            disabled={busy}
                            onClick={() => void runAction(() => onDeleteFact(fact.id))}
                          >
                            {ntr(lang, "memoryDeleteBtn")}
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {tab === "rules" && (
        <div className="nod-stack">
          <section className="nod-section-card">
            <h3>{ntr(lang, "standingTitle")}</h3>
            <p className="field-hint">{ntr(lang, "standingHint")}</p>
            <textarea
              className="field nod-textarea"
              rows={3}
              value={standingDraft}
              placeholder={ntr(lang, "standingPlaceholder")}
              onChange={(e) => setStandingDraft(e.target.value)}
            />
            <div className="nod-limit-actions">
              <button
                type="button"
                className="btn btn-go btn-sm"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => onUpdateSettings({ standingInstruction: standingDraft.trim() }),
                    lang === "fr" ? "Consignes enregistrées." : "Instructions saved.",
                  )
                }
              >
                {ntr(lang, "standingSave")}
              </button>
            </div>
          </section>

          <section className="nod-section-card">
            <h3>{ntr(lang, "writingStyleTitle")}</h3>
            <p className="field-hint">{ntr(lang, "writingStyleHint")}</p>
            <textarea
              className="field nod-textarea"
              rows={2}
              maxLength={600}
              value={writingStyleDraft}
              placeholder={ntr(lang, "writingStylePlaceholder")}
              onChange={(e) => setWritingStyleDraft(e.target.value)}
            />
            <div className="nod-limit-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    // The portrait is proposed, never imposed: the owner reads it, then saves it.
                    const learned = await api.learnOutlookWritingStyle(false);
                    setWritingStyleDraft(learned.style.slice(0, 600));
                  }, ntr(lang, "writingStyleLearned"))
                }
              >
                {ntr(lang, "writingStyleLearn")}
              </button>
              <button
                type="button"
                className="btn btn-go btn-sm"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => onUpdateSettings({ writingStyle: writingStyleDraft.trim() }),
                    ntr(lang, "writingStyleSaved"),
                  )
                }
              >
                {ntr(lang, "writingStyleSave")}
              </button>
            </div>
          </section>

          <section className="nod-section-card">
            <h3>{ntr(lang, "rulesTitle")}</h3>
            <p className="field-hint">{ntr(lang, "rulesHint")}</p>

            <form className="nod-add-row" onSubmit={handleAddRule}>
              <select
                className="field nod-select"
                value={ruleCategory}
                onChange={(e) => setRuleCategory(e.target.value as RuleCategory)}
              >
                <option value="approval">{ntr(lang, "rulesCategoryApproval")}</option>
                <option value="autonomy">{ntr(lang, "rulesCategoryAutonomy")}</option>
                <option value="preference">{ntr(lang, "rulesCategoryPreference")}</option>
              </select>
              <input
                className="field"
                value={ruleText}
                placeholder={ntr(lang, "rulesPlaceholder")}
                onChange={(e) => setRuleText(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-go btn-sm"
                disabled={busy || !ruleText.trim()}
              >
                {ntr(lang, "rulesAdd")}
              </button>
            </form>

            <div className="nod-presets">
              <span className="field-hint">{ntr(lang, "rulesPresets")} :</span>
              <div className="nod-preset-chips">
                {RULE_PRESETS[lang].map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="mini-btn"
                    disabled={busy}
                    onClick={() => void runAction(() => onAddRule(preset))}
                  >
                    + {preset.text}
                  </button>
                ))}
              </div>
            </div>

            {rules.length === 0 ? (
              <p className="field-hint">{ntr(lang, "rulesEmpty")}</p>
            ) : (
              <ul className="nod-card-list">
                {rules.map((rule) => (
                  <li key={rule.id} className="nod-item-card">
                    <div className="nod-item-main">
                      <p className={`nod-item-text${rule.enabled ? "" : " t-idle"}`}>{rule.text}</p>
                      <div className="nod-item-meta">
                        <span className="nod-chip">{ntr(lang, RULE_CAT_KEYS[rule.category])}</span>
                      </div>
                    </div>
                    <div className="nod-item-actions">
                      <button
                        type="button"
                        /* A rule at rest finds its way back by the action that lights it again: the go fill, as a paused routine */
                        className={`mini-btn${rule.enabled ? "" : " btn-go"}`}
                        disabled={busy}
                        onClick={() => void runAction(() => onToggleRule(rule.id, !rule.enabled))}
                      >
                        {rule.enabled
                          ? lang === "fr"
                            ? "Mettre en pause"
                            : "Pause"
                          : lang === "fr"
                            ? "Activer"
                            : "Enable"}
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        disabled={busy}
                        onClick={() => void runAction(() => onDeleteRule(rule.id))}
                      >
                        {ntr(lang, "memoryDeleteBtn")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="nod-section-card">
            <div className="nod-section-head">
              <h3>
                <IconMoon size={14} />
                <span>{ntr(lang, "quietHoursTitle")}</span>
              </h3>
            </div>
            <p className="field-hint">{ntr(lang, "quietHoursHint")}</p>
            <div className="nod-quiet-row">
              <label className="check">
                <input
                  type="checkbox"
                  checked={Boolean(settings.quietHoursEnabled)}
                  onChange={(e) =>
                    void runAction(() => onUpdateSettings({ quietHoursEnabled: e.target.checked }))
                  }
                />
                <span>{ntr(lang, "quietHoursEnable")}</span>
              </label>
              <label className="nod-time-field">
                <span>{ntr(lang, "quietHoursFrom")}</span>
                <input
                  type="time"
                  className="field nod-time"
                  value={settings.quietHoursStart || "22:00"}
                  onChange={(e) =>
                    void runAction(() => onUpdateSettings({ quietHoursStart: e.target.value }))
                  }
                />
              </label>
              <label className="nod-time-field">
                <span>{ntr(lang, "quietHoursTo")}</span>
                <input
                  type="time"
                  className="field nod-time"
                  value={settings.quietHoursEnd || "08:00"}
                  onChange={(e) =>
                    void runAction(() => onUpdateSettings({ quietHoursEnd: e.target.value }))
                  }
                />
              </label>
            </div>
          </section>
        </div>
      )}

      {tab === "skills" && (
        <div className="nod-stack">
          <section className="nod-section-card">
            <h3>{ntr(lang, "skillsAddTitle")}</h3>
            <p className="field-hint">{ntr(lang, "skillsHint")}</p>
            <form className="nod-skill-form" onSubmit={handleCreateSkill}>
              <div className="nod-add-row">
                <input
                  className="field"
                  value={skillName}
                  placeholder={ntr(lang, "skillsNamePlaceholder")}
                  onChange={(e) => setSkillName(e.target.value)}
                />
                <input
                  className="field"
                  value={skillDesc}
                  placeholder={ntr(lang, "skillsDescPlaceholder")}
                  onChange={(e) => setSkillDesc(e.target.value)}
                />
              </div>
              <textarea
                className="field nod-textarea"
                rows={4}
                value={skillBody}
                placeholder={ntr(lang, "skillsBodyPlaceholder")}
                onChange={(e) => setSkillBody(e.target.value)}
              />
              <div className="nod-limit-actions">
                <button
                  type="submit"
                  className="btn btn-go btn-sm"
                  disabled={busy || !skillName.trim() || !skillBody.trim()}
                >
                  {ntr(lang, "skillsCreate")}
                </button>
              </div>
            </form>
          </section>

          {learnedSkills.length === 0 ? (
            <p className="field-hint">{ntr(lang, "skillsEmpty")}</p>
          ) : (
            <ul className="nod-card-list">
              {learnedSkills.map((skill) => {
                const isEditing = editingSkillId === skill.id;
                return (
                  <li key={skill.id} className="nod-item-card nod-skill-card">
                    <div className="nod-skill-top">
                      <div>
                        <b>{skill.name}</b>
                        <span className="nod-chip">{ntr(lang, "skillsVersion", { v: skill.version })}</span>
                        {skill.stale && <span className="nod-chip t-waiting">{ntr(lang, "skillsStale")}</span>}
                      </div>
                      <div className="nod-item-actions">
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => {
                            if (isEditing) {
                              setEditingSkillId(null);
                            } else {
                              setEditingSkillId(skill.id);
                              setEditSkillDesc(skill.description);
                              setEditSkillBody(skill.body);
                            }
                          }}
                        >
                          <IconEdit size={14} />
                          <span>{ntr(lang, "memoryEditBtn")}</span>
                        </button>
                        {skill.history.length > 0 && (
                          <button
                            type="button"
                            className="mini-btn"
                            disabled={busy}
                            onClick={() => {
                              const prev = skill.history[skill.history.length - 1]!;
                              void runAction(() => onRollbackLearnedSkill(skill.id, prev.version));
                            }}
                          >
                            <IconRotate size={14} />
                            <span>
                              {ntr(lang, "skillsRollback", {
                                v: skill.history[skill.history.length - 1]!.version,
                              })}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="mini-btn"
                          disabled={busy}
                          onClick={() => void runAction(() => onDeleteLearnedSkill(skill.id))}
                        >
                          {ntr(lang, "memoryDeleteBtn")}
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="nod-edit-inline">
                        <input
                          className="field"
                          value={editSkillDesc}
                          placeholder={ntr(lang, "skillsDescPlaceholder")}
                          onChange={(e) => setEditSkillDesc(e.target.value)}
                        />
                        <textarea
                          className="field nod-textarea"
                          rows={4}
                          value={editSkillBody}
                          onChange={(e) => setEditSkillBody(e.target.value)}
                        />
                        <div className="nod-limit-actions">
                          <button
                            type="button"
                            className="btn btn-go btn-sm"
                            disabled={busy || !editSkillBody.trim()}
                            onClick={() =>
                              void runAction(async () => {
                                await onSaveLearnedSkill({
                                  id: skill.id,
                                  name: skill.name,
                                  description: editSkillDesc.trim(),
                                  body: editSkillBody.trim(),
                                });
                                setEditingSkillId(null);
                              })
                            }
                          >
                            {lang === "fr" ? "Enregistrer la nouvelle version" : "Save new version"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {skill.description && <p className="field-hint">{skill.description}</p>}
                        <pre className="nod-skill-body">{skill.body}</pre>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
