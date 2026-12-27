/**
 * The types of the tools of the thinny agent. Every tool of files, commands
 * or else wears this shape: a decision before it runs, a result after.
 */

import type { LlmChatRequest, LlmChatResult } from "../llm-client";


export interface AgentToolContext {
  /** The folder of the project: every write stays inside it. */
  cwd: string;
  /** Carried for a long read or walk, not consulted yet. */
  signal: AbortSignal;
  /** The absolute paths of the files read in this turn: a file is written only after it was read. */
  readFiles: Set<string>;
  /** The folder of the owner. */
  home: string;
}

export interface AgentToolDecision {
  decision: "run" | "ask" | "deny";
  /** One sentence: on the card of approval, or told to the model with the refusal. */
  reason: string;
  /**
   * True for a question the mode `agentApprovals: "full"` cannot turn away:
   * the loop asks the owner anyway. It serves the setting
   * `computerUseRequireApproval` (Ruling P3-g), the more specific word of the
   * owner about the actions on the screen of the built-in agent; every other
   * question stays answerable by "full" (P2-r), but the one that carries
   * `refusal`.
   */
  mandatory?: boolean;
  /**
   * What the model reads when the mode `agentApprovals: "full"` refuses the
   * call instead of turning its question away. Present only on the question
   * the mode keeps: the shell tool naming a file of credentials of another
   * tool. Under "ask" the card is raised as for any question, and the
   * approval of the owner lifts it.
   */
  refusal?: string;
}

export interface AgentToolResult {
  ok: boolean;
  /** What the model reads, cut by the tool to what it can use. */
  output: string;
  /** The whole output for the page, when it is longer than what the model reads. */
  outputFull?: string;
  /** One line for the card. */
  summary: string;
  /** The files read, written or renamed, absolute. */
  filePaths?: string[];
}

export interface AgentTool {
  name: string;
  description: string;
  /** A JSON schema of the arguments: an object. */
  parameters: Record<string, unknown>;
  /** Says whether the call runs alone, asks the owner, or never runs. */
  decide(args: Record<string, unknown>, ctx: AgentToolContext): AgentToolDecision;
  /**
   * Runs a call that was allowed: it is called only after `decide` said run,
   * or after the owner approved an ask. A refusal or a failure is a result
   * with `ok: false`, never a throw. It refuses what no approval lifts: a
   * file of secrets, a file written without being read in this turn, the
   * size, the no-op edit. Outside the project it refuses unless `approved`
   * is true (false by default).
   */
  run(args: Record<string, unknown>, ctx: AgentToolContext, approved?: boolean): Promise<AgentToolResult>;
}

/** Where a turn of the built-in agent gets its model. The key goes to the call and nowhere else. */
export interface AgentModelRoute {
  providerId: string;
  apiKey: string;
  /** The endpoint of a provider the owner added by hand, for those alone. */
  baseUrl?: string;
  model: string;
  /** What the console says of it: the provider and the model. */
  label: string;
}

/** The client of models the loop talks to: the one of the assistant, or one written by a test. */
export interface AgentModelClient {
  chat(request: LlmChatRequest): Promise<LlmChatResult>;
}
