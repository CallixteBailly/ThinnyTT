import React, { Suspense } from "react";
import { splitThinkingSections } from "./fileLinks";
import { ReasoningBlock } from "./ReasoningBlock";

/**
 * The Markdown engine (Streamdown and its parsers) is a few hundred kB. It loads as its own
 * chunk, started right away so it is normally ready before the first message is drawn, and
 * the text shows plainly for the short moment it is not.
 */
const MarkdownRenderer = React.lazy(() => import("./MarkdownRenderer"));
void import("./MarkdownRenderer");

export interface ChatMarkdownProps {
  text: string;
  /** True while the text is still arriving: unterminated markup is repaired on the fly. */
  streaming?: boolean;
  className?: string;
}

/** Text shown while the Markdown engine is still loading: the raw words, never a blank area. */
const PendingText: React.FC<{ text: string }> = ({ text }) => (
  <div className="chat-md-body chat-md-pending">{text}</div>
);

/** Agent text as Markdown, with reasoning blocks and file links handled. */
export const ChatMarkdown: React.FC<ChatMarkdownProps> = React.memo(({ text, streaming = false, className }) => {
  const sections = splitThinkingSections(text);

  return (
    <div className={`chat-md ${streaming ? "is-streaming" : ""} ${className ?? ""}`.trim()}>
      {sections.map((section, index) =>
        section.type === "thinking" ? (
          <ReasoningBlock key={`think-${index}`} text={section.text} live={streaming && index === sections.length - 1} />
        ) : (
          <Suspense key={`text-${index}`} fallback={<PendingText text={section.text} />}>
            <MarkdownRenderer text={section.text} streaming={streaming} />
          </Suspense>
        )
      )}
    </div>
  );
});
ChatMarkdown.displayName = "ChatMarkdown";
