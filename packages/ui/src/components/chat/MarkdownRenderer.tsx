import React, { isValidElement, useEffect, useRef, useState } from "react";
import { reportTitle, withoutEmojiMarkdown } from "@thinnytt/shared";
import { Streamdown, type Components } from "streamdown";
import type { Element, ElementContent } from "hast";
import { IconCheck, IconCopy } from "../Icons";
import { useT } from "../../i18n";
import { copyText, openExternalUrl } from "../../api";
import { FileChip } from "./FileChip";
import { useChatActions } from "./ChatActions";
import { recapLines } from "./recap";
import { tokenizeFileLinks } from "./fileLinks";
import { useFileLinks } from "./textLinks";

type MdProps<T extends keyof React.JSX.IntrinsicElements> = React.JSX.IntrinsicElements[T] & {
  node?: Element | undefined;
};

const COPY_RESET_MS = 1600;

/** Whether a piece of inline code is exactly one file path (and so can become a link). */
function isSingleFilePath(text: string): boolean {
  const tokens = tokenizeFileLinks(text);
  return tokens.length === 1 && tokens[0]!.type === "file" && tokens[0]!.value === text;
}

function hastText(node: Element | undefined): string {
  if (!node) return "";
  const parts: string[] = [];
  const walk = (child: ElementContent) => {
    if (child.type === "text") parts.push(child.value);
    else if (child.type === "element") child.children.forEach(walk);
  };
  node.children.forEach(walk);
  return parts.join("");
}

/** Classes of a nested code element, for callers that receive the wrapping element. */
function codeNodeClasses(node: Element | undefined): unknown {
  const child = node?.children.find((item) => item.type === "element" && item.tagName === "code");
  return child && child.type === "element" ? child.properties.className : undefined;
}

const MarkdownText: React.FC<MdProps<"p">> = ({ node: _node, children, ...rest }) => {
  const content = useFileLinks(children);
  // A paragraph holding only an image or a code block is unwrapped, as Streamdown does.
  const only = React.Children.toArray(children).filter((child) => child !== null && child !== "");
  if (only.length === 1 && isValidElement<{ node?: Element }>(only[0])) {
    const tag = only[0].props.node?.tagName;
    if (tag === "img" || tag === "code") return <>{content}</>;
  }
  return <p {...rest}>{content}</p>;
};

const MarkdownHeading: React.FC<MdProps<"h1"> & { tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6" }> = ({
  tag,
  node: _node,
  children,
  ...rest
}) => {
  const content = useFileLinks(children);
  return React.createElement(tag, { ...rest, className: `chat-h chat-h-${tag}` }, content);
};

const MarkdownList: React.FC<MdProps<"ul"> & { tag: "ul" | "ol" }> = ({ tag, node: _node, className, ...rest }) =>
  React.createElement(tag, { ...rest, className: `chat-list ${className ?? ""}`.trim() });

const MarkdownListItem: React.FC<MdProps<"li">> = ({ node: _node, children, ...rest }) => {
  const content = useFileLinks(children);
  return <li {...rest}>{content}</li>;
};

const MarkdownAnchor: React.FC<MdProps<"a">> = ({
  node: _node,
  children,
  href,
  title,
  target: _target,
  rel: _rel,
  ...rest
}) => (
  <a
    {...rest}
    href={href}
    className="chat-link"
    title={title ?? (typeof href === "string" ? href : undefined)}
    onClick={(event) => {
      // The console must never navigate away: links open in the default browser.
      event.preventDefault();
      if (typeof href === "string") openExternalUrl(href);
    }}
  >
    {children}
  </a>
);

const MarkdownInlineCode: React.FC<MdProps<"code">> = ({ node: _node, children, className, ...rest }) => {
  const { onOpenFile } = useChatActions();
  const text = React.Children.toArray(children)
    .filter((child): child is string => typeof child === "string")
    .join("");
  const candidate = text.trim();
  if (candidate.length > 0 && candidate.length <= 260 && isSingleFilePath(candidate)) {
    return <FileChip path={candidate} onOpenFile={onOpenFile} />;
  }
  return (
    <code {...rest} className="chat-code">
      {children}
    </code>
  );
};

const MarkdownCodeBlock: React.FC<MdProps<"code">> = ({ node, children, className }) => {
  const t = useT();
  const { onOpenReport } = useChatActions();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    []
  );

  // Streamdown hands the block to the code element itself (its className carries the language).
  const classes = node?.tagName === "code" ? node.properties.className : codeNodeClasses(node);
  const language =
    (Array.isArray(classes) ? classes.map(String) : []).find((name) => name.startsWith("language-"))?.slice(9)?.toLowerCase() ??
    "";
  const code = hastText(node).replace(/\n$/, "");

  // The recap of a task reads in the normal type, not as code.
  if (language === "recap") {
    return (
      <div className="recap-inline">
        <div className="recap-inline-label">{t("recap")}</div>
        {recapLines(code).map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
    );
  }

  // The report page of a task is read on its tab, not as code: the transcript names it and opens it.
  if (language === "report" || language === "rapport") {
    return (
      <div className="recap-inline report-inline">
        <div className="recap-inline-label">{t("report")}</div>
        <p>{reportTitle(code) ?? t("reportWritten")}</p>
        {onOpenReport && (
          <button type="button" className="mini-btn report-inline-open" onClick={onOpenReport}>
            {t("reportOpen")}
          </button>
        )}
      </div>
    );
  }

  const copy = async () => {
    if (await copyText(code)) {
      setCopied(true);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), COPY_RESET_MS);
    }
  };

  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span className="codeblock-lang">{language || t("codeBlock")}</span>
        <button
          type="button"
          className={`icon-btn has-label codeblock-copy${copied ? " is-done" : ""}`}
          title={copied ? t("copied") : t("copy")}
          onClick={(event) => {
            event.stopPropagation();
            void copy();
          }}
        >
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          <span>{copied ? t("copied") : t("copy")}</span>
        </button>
      </div>
      <pre className={`codeblock-pre ${className ?? ""}`.trim()}>
        <code>{code || children}</code>
      </pre>
    </div>
  );
};

const MarkdownImage: React.FC<MdProps<"img">> = ({ node: _node, src, alt }) => {
  const t = useT();
  // Inline images render; remote ones stay a link so an agent transcript never fetches anything by itself.
  if (typeof src === "string" && /^data:image\//i.test(src)) {
    return <img className="chat-img" src={src} alt={alt ?? ""} />;
  }
  return (
    <span className="chat-image-note">
      {alt || t("image")}
      {typeof src === "string" && /^https?:\/\//i.test(src) ? (
        <>
          {" "}
          <MarkdownAnchor href={src}>{src}</MarkdownAnchor>
        </>
      ) : null}
    </span>
  );
};

const MarkdownTable: React.FC<MdProps<"table">> = ({ node: _node, children, ...rest }) => (
  <div className="chat-table-wrap">
    <table {...rest} className="chat-table">
      {children}
    </table>
  </div>
);

const MarkdownTableCell: React.FC<MdProps<"td"> & { tag: "td" | "th" }> = ({
  tag,
  node: _node,
  children,
  align,
  ...rest
}) => {
  const content = useFileLinks(children);
  return React.createElement(
    tag,
    {
      ...rest,
      className: tag === "th" ? "chat-th" : "chat-td",
      style: align ? { textAlign: align } : undefined,
    },
    content
  );
};

const MarkdownTaskCheckbox: React.FC<MdProps<"input">> = ({ type, checked }) =>
  type === "checkbox" ? (
    <span className={`chat-task ${checked ? "is-checked" : ""}`} aria-hidden="true">
      {checked ? <IconCheck size={12} /> : null}
    </span>
  ) : null;

/**
 * Every element gets our own markup and classes. Streamdown's defaults ship Tailwind utility
 * names (translucent controls, long transitions) that have no place in the console design.
 */
const COMPONENTS: Components = {
  p: MarkdownText,
  h1: (props) => <MarkdownHeading tag="h1" {...props} />,
  h2: (props) => <MarkdownHeading tag="h2" {...props} />,
  h3: (props) => <MarkdownHeading tag="h3" {...props} />,
  h4: (props) => <MarkdownHeading tag="h4" {...props} />,
  h5: (props) => <MarkdownHeading tag="h5" {...props} />,
  h6: (props) => <MarkdownHeading tag="h6" {...props} />,
  ul: (props) => <MarkdownList tag="ul" {...props} />,
  ol: (props) => <MarkdownList tag="ol" {...props} />,
  li: MarkdownListItem,
  a: MarkdownAnchor,
  blockquote: ({ node: _node, ...rest }) => <blockquote {...rest} className="chat-quote" />,
  hr: ({ node: _node, ...rest }) => <hr {...rest} className="chat-hr" />,
  img: MarkdownImage,
  code: MarkdownCodeBlock,
  inlineCode: MarkdownInlineCode,
  table: MarkdownTable,
  thead: ({ node: _node, ...rest }) => <thead className="chat-thead">{rest.children}</thead>,
  tbody: ({ node: _node, ...rest }) => <tbody>{rest.children}</tbody>,
  tr: ({ node: _node, ...rest }) => <tr>{rest.children}</tr>,
  th: (props) => <MarkdownTableCell tag="th" {...props} />,
  td: (props) => <MarkdownTableCell tag="td" {...props} />,
  strong: ({ node: _node, ...rest }) => <strong>{rest.children}</strong>,
  sub: ({ node: _node, ...rest }) => <sub>{rest.children}</sub>,
  sup: ({ node: _node, ...rest }) => <sup>{rest.children}</sup>,
  section: ({ node: _node, ...rest }) => <section>{rest.children}</section>,
  input: MarkdownTaskCheckbox,
};

const LINK_SAFETY = { enabled: false };

export interface MarkdownRendererProps {
  text: string;
  /** True while the text is still arriving: unterminated markup is repaired on the fly. */
  streaming?: boolean;
}

/**
 * Streamdown backed renderer for one stretch of agent text. No emoji is drawn: the console tells
 * a state by its dot and its word, and a model that writes one is answered by the words alone.
 */
const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ text, streaming = false }) => (
  <Streamdown
    mode={streaming ? "streaming" : "static"}
    components={COMPONENTS}
    linkSafety={LINK_SAFETY}
    animated={false}
    controls={false}
    tableMaxHeight={0}
    codeBlockMaxHeight={0}
    className="chat-md-body"
  >
    {withoutEmojiMarkdown(text)}
  </Streamdown>
);

export default MarkdownRenderer;
