import React, { useState } from "react";
import type { ReportTreeNode } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { IconChevron } from "../Icons";

/** What a folder holds, files and folders together, the entries its cap left out included. */
export const holds = (node: ReportTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + holds(child), 0) + (node.more ?? 0);

export interface ReportTreeProps {
  node: ReportTreeNode;
  /** Folders shown open from this node. Two at the root. */
  openDepth?: number;
}

/** The folder of a project as a tree: folders open two levels, each says what it holds. */
export const ReportTree: React.FC<ReportTreeProps> = ({ node, openDepth = 2 }) => {
  const t = useT();
  return (
    <ul className="rtree">
      {(node.children ?? []).map((child) =>
        child.kind === "file" ? (
          <li key={child.name} className="rtree-file">
            {child.name}
          </li>
        ) : (
          <TreeFolder key={child.name} node={child} openDepth={openDepth - 1} />
        ),
      )}
      {node.more ? <li className="rtree-more">{node.more === 1 ? t("reportTreeMoreOne") : t("reportTreeMoreMany", { n: node.more })}</li> : null}
    </ul>
  );
};

const TreeFolder: React.FC<{ node: ReportTreeNode; openDepth: number }> = ({ node, openDepth }) => {
  const t = useT();
  const [open, setOpen] = useState(openDepth > 0);
  const count = holds(node);
  return (
    <li className="rtree-dir">
      <button type="button" className="rtree-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <IconChevron size={14} className="ptab-chevron" />
        <span className="rtree-name">{node.name}/</span>
        <span className="rtree-count">{count === 1 ? t("reportTreeCountOne") : t("reportTreeCountMany", { n: count })}</span>
      </button>
      {open ? <ReportTree node={node} openDepth={openDepth} /> : null}
    </li>
  );
};
