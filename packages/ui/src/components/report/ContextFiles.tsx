import React from "react";
import type { ProjectContextFile } from "@thinnytt/shared";
import { useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";

export interface ContextFilesProps {
  files: ProjectContextFile[];
  onRead: (file: ProjectContextFile) => void;
}

/** The context files of the folder: there or not, with their size and their date. Read on demand, never written. */
export const ContextFiles: React.FC<ContextFilesProps> = ({ files, onRead }) => {
  const t = useT();
  const lang = useLang();
  const nowMs = Date.now();
  return (
    <section className="journal-section" aria-labelledby="ctx-files">
      <h2 id="ctx-files" className="journal-head">{t("contextFilesHead")}</h2>
      <p className="skse-state">{t("contextFilesHint")}</p>
      <ul className="skse-list">
        {files.map((file) => (
          <li key={file.name} className="skse-row">
            <span className="brs-name">{file.name}</span>
            <span className="skse-state">
              {file.present
                ? `${t((file.size ?? 0) === 1 ? "contextBytesOne" : "contextBytesMany", { count: file.size ?? 0 })} · ${formatRelativeTime(file.modifiedAt ?? "", lang, nowMs)}`
                : t("contextFileAbsent")}
            </span>
            {file.present ? (
              <button type="button" className="mini-btn" aria-label={t("contextFileRead", { name: file.name })} onClick={() => onRead(file)}>
                {t("skillsRead")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
};
