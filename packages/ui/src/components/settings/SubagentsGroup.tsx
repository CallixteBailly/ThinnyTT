import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  SUBAGENTS_INLINE_MAX,
  type HarnessItem,
  type SubagentDefinition,
  type SubagentDraft,
  type SubagentExportTool,
} from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import { chipsOfLine } from "../report/SpecialistForm";
import { SettingGroup, SettingNote, SettingRow, useStr } from "./primitives";

const EXPORT_TOOLS = ["claude", "zcode"] as const;
const TOOL_LABELS = { claude: "Claude Code", zcode: "ZCode" } as const;

export function importableSubagents(items: HarnessItem[]): HarnessItem[] {
  return items.filter((item) =>
    item.path && item.kind === "subagent" && EXPORT_TOOLS.some((tool) => item.tools.includes(tool)),
  );
}

export function SubagentRow({ item, note, busy, onEdit, onToggle, onExport }: {
  item: SubagentDefinition;
  note?: string;
  busy?: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onExport: (tool: SubagentExportTool, remove: boolean) => void;
}) {
  const s = useStr();
  const t = useT();
  const facts = [
    item.tools.length > 0 && <code key="tools" className="is-code">{item.tools.join(", ")}</code>,
    item.model && <code key="model" className="is-code">{item.model}</code>,
    item.skills.length > 0 && s("specialistSkills", { count: item.skills.length }),
    ...EXPORT_TOOLS.filter((tool) => item.exported?.includes(tool))
      .map((tool) => s("subagentExportedTo", { tool: TOOL_LABELS[tool] })),
  ].filter(Boolean);
  return (
    <div className={`spec-item${item.available ? "" : " is-forgotten"}`}>
      <SettingRow label={item.name} description={item.available ? item.description : undefined} note={item.available &&
        facts.map((fact, index) => <React.Fragment key={index}>{index > 0 && " · "}{fact}</React.Fragment>)} wide>
        <div className="kcard-actions">
          <button type="button" className="mini-btn" disabled={busy} onClick={onEdit}>{t("actionEdit")}</button>
          <button type="button" className="mini-btn" disabled={busy} onClick={onToggle}>
            {s(item.available ? "subagentRetire" : "subagentWake")}
          </button>
          {EXPORT_TOOLS.map((tool) => {
            const remove = Boolean(item.exported?.includes(tool));
            if (!item.available && !remove) return null;
            return (
              <button key={tool} type="button" className="mini-btn" disabled={busy} onClick={() => onExport(tool, remove)}>
                {s(remove ? "subagentRemoveFrom" : "subagentAddTo", { tool: TOOL_LABELS[tool] })}
              </button>
            );
          })}
        </div>
      </SettingRow>
      {note && <p className="set-note" role="status">{note}</p>}
    </div>
  );
}

export function SubagentForm({ item, busy, onSave, onCancel }: {
  item?: SubagentDefinition;
  busy: boolean;
  onSave: (draft: SubagentDraft) => void;
  onCancel: () => void;
}) {
  const s = useStr();
  const t = useT();
  return (
    <form className="kedit" onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      const fields = new FormData(event.currentTarget);
      const value = (key: string) => String(fields.get(key) ?? "").trim();
      const name = value("name");
      if (name) onSave({
        name,
        description: value("description"),
        instructions: value("instructions"),
        tools: chipsOfLine(value("tools")),
        model: value("model"),
        skills: chipsOfLine(value("skills")),
      });
    }}>
      <label className="brs-field">
        <span>{s("subagentFieldName")}</span>
        <input className="field" name="name" required maxLength={80} defaultValue={item?.name} />
      </label>
      <label className="brs-field">
        <span>{s("subagentFieldModel")}</span>
        <input className="field is-code" name="model" defaultValue={item?.model} />
      </label>
      <label className="brs-field is-wide">
        <span>{s("subagentFieldWhen")}</span>
        <textarea className="field" name="description" rows={2} defaultValue={item?.description} />
      </label>
      <label className="brs-field is-wide">
        <span>{s("subagentFieldInstructions")}</span>
        <textarea className="field is-code" name="instructions" rows={6} defaultValue={item?.instructions} />
      </label>
      <label className="brs-field is-wide">
        <span>{s("subagentFieldTools")}</span>
        <input className="field is-code" name="tools" defaultValue={item?.tools.join(", ")} />
      </label>
      <label className="brs-field is-wide">
        <span>{s("subagentFieldSkills")}</span>
        <input className="field is-code" name="skills" defaultValue={item?.skills.join(", ")} />
      </label>
      <div className="kcard-actions">
        <button type="submit" className="btn btn-sm btn-go" disabled={busy}>{t("actionSave")}</button>
        <button type="button" className="mini-btn" onClick={onCancel} disabled={busy}>{t("actionCancel")}</button>
      </div>
    </form>
  );
}

export function SubagentsGroup({ revision = 0, showInlineCap = true, children }: {
  revision?: number;
  showInlineCap?: boolean;
  children?: React.ReactNode;
}) {
  const s = useStr();
  const [items, setItems] = useState<SubagentDefinition[] | null>(null);
  const [editing, setEditing] = useState<SubagentDefinition | "new" | null>(null);
  const [imports, setImports] = useState<HarnessItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const readId = useRef(0);

  const load = useCallback(async () => {
    const id = ++readId.current;
    try {
      const result = await api.listSubagents();
      if (id !== readId.current) return;
      setItems(result.subagents);
      setLoadFailed(false);
    } catch {
      if (id === readId.current) setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      const pane = listRef.current?.closest<HTMLElement>(".settings-pane");
      if (pane && !pane.hidden && document.visibilityState === "visible") void load();
    }, 5000);
    return () => {
      ++readId.current;
      clearInterval(timer);
    };
  }, [load, revision]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : s("subagentsUnavailable"));
    } finally {
      setBusy(false);
    }
  };
  const save = (draft: SubagentDraft) => run(async () => {
    if (!editing) return;
    if (editing === "new") await api.createSubagent(draft);
    else await api.updateSubagent(editing.id, draft);
    setEditing(null);
    await load();
  });
  const exportItem = (item: SubagentDefinition, tool: SubagentExportTool, remove: boolean) => run(async () => {
    let note = "";
    if (remove) {
      const result = await api.removeSubagentExport(item.id, tool);
      if (result.kept) note = s("subagentKept");
    } else {
      const result = await api.exportSubagent(item.id, tool);
      if (result.conflict) note = s("subagentConflict", { file: `${item.slug}.md`, tool: TOOL_LABELS[tool] });
    }
    setNotes((previous) => ({ ...previous, [item.id]: note }));
    await load();
  });
  const active = items?.filter((item) => item.available).length ?? 0;
  return (
    <SettingGroup title={s("groupSubagents")} hint={s("subagentsHint")}>
      {children}
      <div ref={listRef} className="spec-list">
        {loadFailed && <SettingNote>{s("subagentsUnavailable")}</SettingNote>}
        {!items && !loadFailed && <SettingNote>{s("reading")}</SettingNote>}
        {items?.length === 0 && <SettingNote>{s("subagentsEmpty")}</SettingNote>}
        {items?.map((item) => <SubagentRow
          key={item.id}
          item={item}
          note={notes[item.id]}
          busy={busy}
          onEdit={() => { setFailure(null); setEditing(item); }}
          onToggle={() => void run(async () => {
            await api.updateSubagent(item.id, { available: !item.available });
            await load();
          })}
          onExport={(tool, remove) => void exportItem(item, tool, remove)}
        />)}
      </div>
      {showInlineCap && active > SUBAGENTS_INLINE_MAX && <SettingNote>{s("subagentsClipped", { passed: SUBAGENTS_INLINE_MAX, total: active })}</SettingNote>}
      {failure && <p className="set-note t-error" role="alert">{failure}</p>}
      {editing && <SubagentForm
        key={editing === "new" ? "new" : editing.id}
        item={editing === "new" ? undefined : editing}
        busy={busy}
        onSave={(draft) => void save(draft)}
        onCancel={() => { setEditing(null); setFailure(null); }}
      />}
      <div className="kcard-actions">
        <button className="btn btn-sm" type="button" disabled={busy || Boolean(editing)} onClick={() => setEditing("new")}>
          {s("subagentNew")}
        </button>
        <button className="btn btn-sm" type="button" disabled={busy} onClick={() => void run(async () => {
          const { inventory } = await api.getHarness();
          setImports(importableSubagents(inventory.items));
        })}>
          {s("subagentImportOpen")}
        </button>
      </div>
      {imports?.length === 0 && <SettingNote>{s("subagentImportEmpty")}</SettingNote>}
      {imports?.map((item) => (
        <SettingRow key={item.path} label={item.name} description={item.description.replace(/\s+/g, " ")}
          note={EXPORT_TOOLS.filter((tool) => item.tools.includes(tool)).map((tool) => TOOL_LABELS[tool]).join(" · ")}>
          <button className="mini-btn" type="button" disabled={busy} onClick={() => void run(async () => {
            await api.importSubagent(item.path);
            setImports(null);
            await load();
          })}>{s("subagentImport")}</button>
        </SettingRow>
      ))}
    </SettingGroup>
  );
}
