import React, { useId } from "react";
import type { HarnessFile } from "@thinnytt/shared";
import { useT } from "../i18n";
import { splitFrontMatter } from "../harness";
import { ChatMarkdown } from "./chat/ChatMarkdown";
import { tildePath } from "./PathText";

/**
 * A file of the inventory open in the console: the name of the file as its heading, its path
 * shortened to the folder of the user, the facts of its front matter as a list, and the body as
 * Markdown. Drawn by the page Inventaire and by the section of a project, so it holds nothing
 * that belongs to one of them alone.
 */
export const HarnessReader: React.FC<{ file: HarnessFile; onClose: () => void }> = ({ file, onClose }) => {
  const t = useT();
  const uid = useId();
  const head = `${uid}-head`;
  const { fields, body } = splitFrontMatter(file.content);
  const name = file.path.split("/").filter(Boolean).pop() ?? file.path;
  return (
    <section className="journal-section skread" aria-labelledby={head}>
      <h2 id={head} className="journal-head">
        {name}
        <button type="button" className="mini-btn" onClick={onClose}>
          {t("skillsReadClose")}
        </button>
      </h2>
      <p className="report-path">{tildePath(file.path)}</p>
      {fields.length > 0 && (
        <ul className="harness-facts">
          {fields.map((field) => (
            <li key={field.key}>
              <span className="harness-fact-key">{field.key}</span>{" "}
              <span className="harness-fact-value">{field.values.join(", ")}</span>
            </li>
          ))}
        </ul>
      )}
      <ChatMarkdown text={body} className="skread-body" />
    </section>
  );
};
