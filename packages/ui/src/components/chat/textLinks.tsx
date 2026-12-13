import React, { isValidElement } from "react";
import type { Element } from "hast";
import { FileChip } from "./FileChip";
import { useChatActions } from "./ChatActions";
import { tokenizeFileLinks } from "./fileLinks";

/**
 * Replaces file paths found in plain text children by file links. Elements are left alone,
 * except that their own text children get the same treatment (inline code decides by itself).
 */
export function withFileLinks(children: React.ReactNode, onOpenFile: (path: string) => void): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child === "string") {
      const tokens = tokenizeFileLinks(child);
      if (tokens.length === 1 && tokens[0]!.type === "text") return child;
      return tokens.map((token, index) =>
        token.type === "file" ? (
          <FileChip key={`${index}-${token.value}`} path={token.value} onOpenFile={onOpenFile} />
        ) : (
          token.value
        )
      );
    }
    if (isValidElement<{ children?: React.ReactNode; node?: Element }>(child)) {
      if (child.props.node?.tagName === "code") return child;
      if (child.props.children !== undefined) {
        return React.cloneElement(child, undefined, withFileLinks(child.props.children, onOpenFile));
      }
    }
    return child;
  });
}

/** Same, bound to the transcript actions of the surrounding chat. */
export function useFileLinks(children: React.ReactNode): React.ReactNode {
  const { onOpenFile } = useChatActions();
  return withFileLinks(children, onOpenFile);
}
