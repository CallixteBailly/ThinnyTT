import React from "react";
import { useT } from "../../i18n";
import { useChatActions } from "./ChatActions";
import { diffFileCounts, summarizeDiff, type DiffSummary } from "./diffSummary";
import { FileChip } from "./FileChip";

/** The files a session changed, listed above its diff with what each one gained and lost. */
export const Deliverables: React.FC<{ summary: DiffSummary }> = ({ summary }) => {
  const t = useT();
  const { onOpenFile } = useChatActions();

  if (summary.files.length === 0) {
    return <p className="inspector-empty-note">{t("deliverablesNone")}</p>;
  }

  return (
    <section className="deliverables" aria-label={t("deliverablesTitle")}>
      <div className="taskblock-head">
        <h3>{t("deliverablesTitle")}</h3>
        <span className="taskblock-meta">
          {summary.deletions > 0
            ? t("deliverablesCount", {
                n: summary.files.length,
                add: `+${summary.additions}`,
                del: `-${summary.deletions}`,
              })
            : t("deliverablesCountNoDel", { n: summary.files.length, add: `+${summary.additions}` })}
        </span>
      </div>
      <ul className="deliverables-list">
        {summary.files.map((file) => {
          const counts = diffFileCounts(file);
          return (
            <li key={file.path} className="deliverable">
              <FileChip path={file.path} onOpenFile={onOpenFile} />
              <span className="deliverable-flags">
                {file.created && <span>{t("fileCreated")}</span>}
                {file.deleted && <span>{t("fileDeleted")}</span>}
                {file.binary && <span>{t("fileBinary")}</span>}
              </span>
              {counts && (
                <span className="deliverable-counts">
                  <span className="diff-add">{counts.additions}</span>
                  {file.deletions > 0 && <span className="diff-del">{counts.deletions}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/** Memo helper: the summary of a diff text, computed only when the diff changes. */
export function deliverablesOf(diff: string): DiffSummary {
  return summarizeDiff(diff);
}
