import React, { useEffect, useMemo, useState } from "react";
import {
  AGENT_MODEL_PRESETS,
  type AgentModelMap,
  type AgentType,
  type ModelsCatalogPayload,
  type ProjectRecord,
} from "@thinnytt/shared";
import { api, type CreateSessionInput } from "../api";
import { AGENT_LABELS, useT } from "../i18n";
import { ConsoleSelect, type ConsoleSelectOption } from "./ConsoleSelect";
import { IconClose } from "./Icons";

export interface NewSessionPanelProps {
  projects: ProjectRecord[];
  defaultAgent: AgentType;
  agentModels?: AgentModelMap;
  initialProjectId?: string;
  initialCwd?: string;
  onClose: () => void;
  onCreate: (input: CreateSessionInput) => Promise<void>;
}

const AGENT_TYPES: readonly AgentType[] = ["claude", "zcode", "hermes", "acp"];

export const NewSessionPanel: React.FC<NewSessionPanelProps> = ({
  projects,
  defaultAgent,
  agentModels,
  initialProjectId,
  initialCwd,
  onClose,
  onCreate,
}) => {
  const initialProject = projects.find((p) => p.id === initialProjectId) ?? null;

  const [mode, setMode] = useState<"project" | "custom">(
    initialProject
      ? "project"
      : initialCwd
      ? "custom"
      : projects.length > 0 && !initialProjectId
      ? "project"
      : "custom"
  );
  const [projectId, setProjectId] = useState<string>(
    initialProject?.id ?? projects[0]?.id ?? ""
  );
  const [customCwd, setCustomCwd] = useState(initialCwd ?? "");
  const initialAgent = initialProject?.defaultAgent ?? defaultAgent;
  const [agentType, setAgentType] = useState<AgentType>(initialAgent);
  const [model, setModel] = useState<string>(agentModels?.[initialAgent] ?? "");
  const [catalog, setCatalog] = useState<ModelsCatalogPayload | null>(null);
  const [title, setTitle] = useState("");
  const [useWorktree, setUseWorktree] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const t = useT();

  useEffect(() => {
    let active = true;
    void api
      .getModelsCatalog()
      .then((res) => {
        if (active) setCatalog(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const projectOptions: ConsoleSelectOption[] = useMemo(
    () =>
      projects.map((p) => ({
        value: p.id,
        label: p.name,
        hint: p.path,
      })),
    [projects]
  );

  const agentOptions: ConsoleSelectOption[] = useMemo(
    () =>
      AGENT_TYPES.map((type) => ({
        value: type,
        label: type === "acp" ? t("acpCustomLabel") : AGENT_LABELS[type],
      })),
    [t]
  );

  const modelOptions: ConsoleSelectOption[] = useMemo(() => {
    const presets = catalog?.agents?.[agentType] ?? AGENT_MODEL_PRESETS[agentType] ?? [];
    const opts: ConsoleSelectOption[] = [
      { value: "", label: t("cliDefaultModel") },
      ...presets.map((m) => ({ value: m, label: m })),
    ];
    if (model && !presets.includes(model)) {
      opts.push({ value: model, label: model });
    }
    return opts;
  }, [catalog, agentType, model, t]);

  const handleProjectChange = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    const found = projects.find((p) => p.id === nextProjectId);
    if (found) {
      setAgentType(found.defaultAgent);
      setModel(agentModels?.[found.defaultAgent] ?? "");
    }
  };

  const handleAgentChange = (nextAgent: AgentType) => {
    setAgentType(nextAgent);
    setModel(agentModels?.[nextAgent] ?? "");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const selectedProject = mode === "project" ? projects.find((p) => p.id === projectId) : null;
    const cwd = mode === "project" ? selectedProject?.path : customCwd.trim();

    if (!cwd) {
      setError(t("selectProjectOrPath"));
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        projectId: selectedProject?.id ?? null,
        cwd,
        agentType,
        model: model.trim() || undefined,
        title: title.trim() || undefined,
        prompt: prompt.trim() || undefined,
        useWorktree,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("createSessionFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-ground"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-session-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="panel-head">
          <h2 id="new-session-title">{t("startNewSession")}</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label={t("closeDialog")}
          >
            <IconClose size={14} />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}
        >
          {projects.length > 0 && (
            <div className="form-row">
              <label id="new-session-source-label">{t("workspaceSource")}</label>
              <div className="seg" role="group" aria-labelledby="new-session-source-label">
                <button
                  type="button"
                  className={`seg-btn ${mode === "project" ? "is-on" : ""}`}
                  onClick={() => setMode("project")}
                >
                  {t("project")}
                </button>
                <button
                  type="button"
                  className={`seg-btn ${mode === "custom" ? "is-on" : ""}`}
                  onClick={() => setMode("custom")}
                >
                  {t("customDir")}
                </button>
              </div>
            </div>
          )}

          {mode === "project" && projects.length > 0 ? (
            <div className="form-row">
              <label id="new-session-project-label">{t("project")}</label>
              <ConsoleSelect
                id="new-session-project"
                value={projectId}
                options={projectOptions}
                onChange={handleProjectChange}
                ariaLabelledBy="new-session-project-label"
              />
            </div>
          ) : (
            <div className="form-row">
              <label htmlFor="new-session-cwd">{t("workingDirectory")}</label>
              <input
                id="new-session-cwd"
                className="field"
                type="text"
                placeholder={t("projectPath")}
                value={customCwd}
                onChange={(e) => setCustomCwd(e.target.value)}
              />
            </div>
          )}

          <div className="form-grid">
            <div className="form-row">
              <label id="new-session-agent-label">{t("agent")}</label>
              <ConsoleSelect
                id="new-session-agent"
                value={agentType}
                options={agentOptions}
                onChange={(val) => handleAgentChange(val as AgentType)}
                ariaLabelledBy="new-session-agent-label"
              />
            </div>

            <div className="form-row">
              <label id="new-session-model-label">{t("sessionModelLabel")}</label>
              <ConsoleSelect
                id="new-session-model"
                value={model}
                options={modelOptions}
                onChange={setModel}
                ariaLabelledBy="new-session-model-label"
              />
            </div>
          </div>

          <div className="form-row">
            <label htmlFor="new-session-title-input">
              {`${t("sessionTitle")} ${t("optional")}`}
            </label>
            <input
              id="new-session-title-input"
              className="field"
              type="text"
              placeholder={t("sessionTitlePlaceholder")}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="form-row">
            <label htmlFor="new-session-prompt">
              {`${t("initialPrompt")} ${t("optional")}`}
            </label>
            <textarea
              id="new-session-prompt"
              className="field"
              rows={4}
              placeholder={t("initialPromptPlaceholder")}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={useWorktree}
              onChange={(e) => setUseWorktree(e.target.checked)}
            />
            <span>{t("useWorktree")}</span>
          </label>

          {error && (
            <div className="notice notice-err" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>
              {t("cancel")}
            </button>
            <button type="submit" className="btn btn-go" disabled={submitting}>
              {submitting ? t("creating") : t("start")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
