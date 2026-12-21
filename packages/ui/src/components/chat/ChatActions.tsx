import { createContext, useContext } from "react";

/** Actions the transcript offers for the content an agent wrote. */
export interface ChatActions {
  /** Shows a file path in Finder. The daemon only accepts paths inside the session folder. */
  onOpenFile: (path: string) => void;
  /** Loads the whole output of a tool call whose card only shows its beginning. */
  onLoadSpill?: (spillId: string) => Promise<string>;
  /** Opens the report page of the session. Absent when the session has none to open. */
  onOpenReport?: () => void;
  /**
   * Opens the report page written by the turn of the given id, in a session that holds several
   * runs. The transcript gives each turn its own `onOpenReport` from it.
   */
  onOpenTurnReport?: (turnId: string) => void;
  /** Opens the page of another session: the subagent a tool call launched. */
  onOpenSession?: (sessionId: string) => void;
}

const NO_ACTIONS: ChatActions = { onOpenFile: () => undefined };

export const ChatActionsContext = createContext<ChatActions>(NO_ACTIONS);

export function useChatActions(): ChatActions {
  return useContext(ChatActionsContext);
}
