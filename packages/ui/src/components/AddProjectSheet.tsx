import React, { useEffect, useId, useRef, useState } from "react";
import type { DetectedProject, DetectProjectsResponse, ProjectRecord } from "@thinnytt/shared";
import { api, isNativeShellAvailable, pickFolder } from "../api";
import { useT, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { IconClose } from "./Icons";
import { PathText, tildePath } from "./PathText";

export interface AddProjectSheetProps {
  lang: UiLang;
  /** The projects ThinnyTT knows: a folder already among them is said and never added twice. */
  projects: readonly ProjectRecord[];
  onClose: () => void;
  /** Adds the folders and answers what the daemon kept and what it refused. */
  onAdd: (paths: string[]) => Promise<AddProjectsResult>;
  /** The projects stand in the list of the shell: the sheet closes and the view says what was added. */
  onAdded: (result: AddProjectsResult) => void;
}

export interface AddProjectsResult {
  added: ProjectRecord[];
  failed: Array<{ path: string; error: string }>;
}

/** What told a folder is a project: proper nouns, the same in both languages of the interface. */
const KIND_LABELS: Readonly<Record<string, string>> = {
  git: "Git",
  node: "Node.js",
  deno: "Deno",
  python: "Python",
  rust: "Rust",
  go: "Go",
  java: "Java",
  kotlin: "Kotlin",
  dotnet: ".NET",
  swift: "Swift",
  dart: "Dart",
  ruby: "Ruby",
  php: "PHP",
  elixir: "Elixir",
  cpp: "C++",
  c: "C",
  csharp: "C#",
  zig: "Zig",
  julia: "Julia",
  haskell: "Haskell",
  scala: "Scala",
  nix: "Nix",
  godot: "Godot",
  unity: "Unity",
  r: "R",
  javascript: "JavaScript",
  typescript: "TypeScript",
  shell: "Shell",
  lua: "Lua",
};

/** The line of what told a folder is a project: "Git · Node.js". */
export function projectKindsLine(kinds: readonly string[]): string {
  return kinds.map((kind) => KIND_LABELS[kind] ?? kind).join(" · ");
}

type Mode = "folder" | "detect";

/** The single folder, as the daemon answered it: found, missing, or already a project. */
export interface FolderState {
  path: string;
  state: "ready" | "missing" | "known";
}

/** What the sheet says under the path of the single folder. */
export function folderNoteOf(
  lang: UiLang,
  folder: FolderState | null,
  checking: boolean,
  knownName: string,
  canPick: boolean,
  picking: boolean = false,
): string {
  // While the panel of the Mac is open, the sheet says so: it is waiting for it, not hanging.
  if (picking) return ntr(lang, "projectsPicking");
  if (checking) return ntr(lang, "projectsDetecting");
  if (folder?.state === "missing") return ntr(lang, "projectsFolderMissing");
  if (folder?.state === "known") return ntr(lang, "projectsFolderKnown", { name: knownName });
  if (folder?.state === "ready") return ntr(lang, "projectsFolderReady");
  // The panel of the Mac is named only where there is one: a plain browser has none.
  return ntr(lang, canPick ? "projectsPathNeededPick" : "projectsPathNeeded");
}

/** What the sheet says under the folder it read: how many projects it holds, and whether it stopped. */
export function detectNoteOf(
  lang: UiLang,
  detection: DetectProjectsResponse | null,
  detecting: boolean,
  canPick: boolean,
  picking: boolean = false,
): string {
  if (picking) return ntr(lang, "projectsPicking");
  if (detecting) return ntr(lang, "projectsDetecting");
  if (!detection) return ntr(lang, canPick ? "projectsPathNeededPick" : "projectsPathNeeded");
  const count = detection.projects.length;
  return [
    count === 0
      ? ntr(lang, "projectsDetectedNone")
      : count === 1
        ? ntr(lang, "projectsDetectedOne", { scanned: detection.scanned })
        : ntr(lang, "projectsDetectedMany", { count, scanned: detection.scanned }),
    ...(detection.truncated ? [ntr(lang, "projectsDetectedTruncated")] : []),
  ].join(" ");
}

/** A project of a reading, as the daemon answers it: it says whether ThinnyTT knows it already. */
export type DetectedProjectRow = DetectedProject & { known: boolean };

/** The projects a folder holds, one row each: ticked to be added, or said as known already. */
export const DetectedProjectList: React.FC<{
  lang: UiLang;
  projects: readonly DetectedProjectRow[];
  ticked: Readonly<Record<string, boolean>>;
  disabled?: boolean;
  onToggle: (path: string) => void;
}> = ({ lang, projects, ticked, disabled = false, onToggle }) => (
  <ul className="nod-card-list add-project-list">
    {projects.map((project) => (
      <li key={project.path} className="nod-item-card">
        <label className="check add-project-row">
          <input
            type="checkbox"
            checked={project.known ? true : ticked[project.path] === true}
            disabled={project.known || disabled}
            onChange={() => onToggle(project.path)}
          />
          <span className="add-project-text">
            <b>{project.name}</b>
            <span className="add-project-meta">{project.known ? ntr(lang, "projectsKnown") : projectKindsLine(project.kinds)}</span>
            <span className="is-code add-project-path" title={project.path}>
              <PathText value={tildePath(project.path)} />
            </span>
          </span>
        </label>
      </li>
    ))}
  </ul>
);

/**
 * The sheet that adds projects from the view Projets: one folder, whose path is written or chosen
 * in the panel of the Mac; or the projects a folder holds, read by the daemon in any language,
 * each ticked to be added and those ThinnyTT knows already left out. The daemon keeps the name of
 * the folder as the name of the project.
 */
export const AddProjectSheet: React.FC<AddProjectSheetProps> = ({ lang, projects, onClose, onAdd, onAdded }) => {
  const t = useT();
  const titleId = useId();
  const [mode, setMode] = useState<Mode>("folder");
  const [path, setPath] = useState("");
  const [folder, setFolder] = useState<FolderState | null>(null);
  const [checking, setChecking] = useState(false);
  const [detection, setDetection] = useState<DetectProjectsResponse | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  // True while the panel of folders of the Mac is open: the sheet waits for the shell to answer.
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const pathRef = useRef<HTMLInputElement | null>(null);
  // The last path asked of the daemon, and the number of the last reading: an answer that comes
  // back after another was asked is dropped.
  const askedPath = useRef("");
  const askedTicket = useRef(0);

  useEffect(() => {
    pathRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const knownByPath = new Map(projects.map((project) => [project.path, project.name]));
  const canPick = isNativeShellAvailable();
  const busy = checking || detecting || adding || picking;

  const checkFolder = async (raw: string) => {
    const value = raw.trim();
    if (!value || value === askedPath.current) return;
    askedPath.current = value;
    askedTicket.current += 1;
    const ticket = askedTicket.current;
    setChecking(true);
    setError("");
    try {
      const found = await api.detectProjects(value);
      if (askedTicket.current !== ticket) return;
      setPath(found.root);
      askedPath.current = found.root;
      setFolder(knownByPath.has(found.root) ? { path: found.root, state: "known" } : { path: found.root, state: "ready" });
    } catch (err) {
      if (askedTicket.current !== ticket) return;
      // The daemon says itself when the folder is not there; another failure is said as it came.
      const failure = err as Error & { status?: number };
      if (failure.status === 400 && failure.message === "Folder not found") {
        setFolder({ path: value, state: "missing" });
      } else {
        setFolder(null);
        setError(failure.message || ntr(lang, "projectsFolderMissing"));
      }
    } finally {
      if (askedTicket.current === ticket) setChecking(false);
    }
  };

  const runDetect = async (raw: string) => {
    const value = raw.trim();
    if (!value || value === askedPath.current) return;
    askedPath.current = value;
    askedTicket.current += 1;
    const ticket = askedTicket.current;
    setDetecting(true);
    setError("");
    try {
      const found = await api.detectProjects(value);
      if (askedTicket.current !== ticket) return;
      setPath(found.root);
      askedPath.current = found.root;
      setDetection(found);
      // Everything ThinnyTT does not know is ticked; what it knows is left out.
      setTicked(Object.fromEntries(found.projects.filter((project) => !project.known).map((project) => [project.path, true])));
    } catch (err) {
      if (askedTicket.current !== ticket) return;
      setDetection(null);
      setError(err instanceof Error && err.message ? err.message : ntr(lang, "projectsFolderMissing"));
    } finally {
      if (askedTicket.current === ticket) setDetecting(false);
    }
  };

  const commitPath = () => {
    if (mode === "folder") void checkFolder(path);
    else void runDetect(path);
  };

  const browse = async () => {
    setPicking(true);
    let picked: string | null;
    try {
      picked = await pickFolder({ path: path.trim() || undefined });
    } finally {
      setPicking(false);
    }
    // Nothing when the panel was closed without a choice: the sheet stays as it was.
    if (picked === null) return;
    setPath(picked);
    if (mode === "folder") void checkFolder(picked);
    else void runDetect(picked);
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setFolder(null);
    setDetection(null);
    setError("");
    // The path already written is read again, the way the new mode reads it.
    askedPath.current = "";
    if (path.trim()) {
      if (next === "folder") void checkFolder(path);
      else void runDetect(path);
    }
  };

  const picked = (detection?.projects ?? []).filter((project) => !project.known && ticked[project.path] === true);
  const chosenPaths = mode === "folder" ? (folder?.state === "ready" ? [folder.path] : []) : picked.map((project) => project.path);
  const canSubmit = !adding && chosenPaths.length > 0;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setAdding(true);
    setError("");
    try {
      const result = await onAdd(chosenPaths);
      onAdded(result);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : ntr(lang, "projectsAddFailed"));
    } finally {
      setAdding(false);
    }
  };

  const folderNote = folderNoteOf(lang, folder, checking, folder ? (knownByPath.get(folder.path) ?? "") : "", canPick, picking);
  const detectNote = detectNoteOf(lang, detection, detecting, canPick, picking);

  return (
    <div
      className="modal-ground"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="panel-head">
          <h2 id={titleId}>{ntr(lang, "projectsAdd")}</h2>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label={t("closeDialog")}>
            <IconClose size={14} />
          </button>
        </div>

        <form className="modal-form" onSubmit={(event) => void handleSubmit(event)}>
          <div className="seg" role="group" aria-label={ntr(lang, "projectsAdd")}>
            <button
              type="button"
              className={`seg-btn${mode === "folder" ? " is-on" : ""}`}
              aria-pressed={mode === "folder"}
              disabled={adding}
              onClick={() => switchMode("folder")}
            >
              {ntr(lang, "projectsSheetModeFolder")}
            </button>
            <button
              type="button"
              className={`seg-btn${mode === "detect" ? " is-on" : ""}`}
              aria-pressed={mode === "detect"}
              disabled={adding}
              onClick={() => switchMode("detect")}
            >
              {ntr(lang, "projectsSheetModeDetect")}
            </button>
          </div>

          <div className="form-row">
            <label htmlFor="add-project-path">
              {mode === "folder" ? ntr(lang, "projectsSheetFolderLabel") : ntr(lang, "projectsSheetRootLabel")}
            </label>
            <div className="add-project-path-row">
              <input
                ref={pathRef}
                id="add-project-path"
                className="field is-code"
                type="text"
                spellCheck={false}
                value={path}
                placeholder={ntr(lang, "projectsSheetPathPlaceholder")}
                autoComplete="off"
                disabled={adding}
                onChange={(event) => setPath(event.target.value)}
                onBlur={commitPath}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitPath();
                  }
                }}
              />
              {canPick && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void browse()}>
                  {ntr(lang, "projectsBrowse")}
                </button>
              )}
              {mode === "detect" && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !path.trim()}
                  onClick={() => void runDetect(path)}
                >
                  {ntr(lang, "projectsDetect")}
                </button>
              )}
            </div>
            <p className="field-hint" role="status">
              {mode === "folder" ? folderNote : detectNote}
            </p>
          </div>

          {mode === "detect" && detection !== null && detection.projects.length > 0 && (
            <div className="form-row">
              <div className="form-row-head">
                <span className="field-hint">
                  {picked.length === 1
                    ? ntr(lang, "projectsPickedOne")
                    : ntr(lang, "projectsPickedMany", { count: picked.length })}
                </span>
                <span className="cua-actions">
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={adding}
                    onClick={() => setTicked(Object.fromEntries(detection.projects.map((project) => [project.path, true])))}
                  >
                    {ntr(lang, "projectsTickAll")}
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={adding || picked.length === 0}
                    onClick={() => setTicked({})}
                  >
                    {ntr(lang, "projectsTickNone")}
                  </button>
                </span>
              </div>
              <DetectedProjectList
                lang={lang}
                projects={detection.projects}
                ticked={ticked}
                disabled={adding}
                onToggle={(projectPath) =>
                  setTicked((prev) => ({ ...prev, [projectPath]: prev[projectPath] !== true }))
                }
              />
            </div>
          )}

          {error && (
            <div className="notice notice-err" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose} disabled={adding}>
              {t("cancel")}
            </button>
            <button type="submit" className="btn btn-go" disabled={!canSubmit}>
              {chosenPaths.length > 1
                ? ntr(lang, "projectsAddMany", { count: chosenPaths.length })
                : ntr(lang, "projectsAddOne")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/** What the view says once its sheet added projects: the count, then the first folder refused, if one was. */
export function addedProjectsNote(lang: UiLang, result: AddProjectsResult): string {
  const count = result.added.length;
  const first = result.added[0];
  const said =
    count === 0
      ? ""
      : count === 1 && first
        ? ntr(lang, "projectsAddedOne", { name: first.name })
        : ntr(lang, "projectsAddedMany", { count });
  const failure = result.failed[0];
  if (!failure) return said;
  const refused = ntr(lang, "projectsAddFailedOne", { path: tildePath(failure.path), error: failure.error });
  return said ? `${said} ${refused}` : refused;
}
