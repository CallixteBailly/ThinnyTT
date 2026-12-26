/**
 * Server-side owner policy enforcement & scheduled output fingerprinting, inspired by Nod's
 * principle that "policy lives in the server, not the prompt" (`trust-jev-policy.ts`,
 * `owner-instructions.ts`, and `schedules.ts` watch change-suppression).
 *
 * Pure deterministic logic: zero network calls, zero LLM calls, impossible for a model to bypass.
 */
import { createHash } from "node:crypto";
import {
  ARTCRAFT_CALL_TOOL,
  ARTCRAFT_DESCRIBE_TOOL,
  ARTCRAFT_DESTRUCTIVE_TEXT,
  ARTCRAFT_FIND_TOOLS,
  ARTCRAFT_GATE_TEXT,
  ARTCRAFT_LIST_APPS,
  OPEN_CONNECTOR_DESTRUCTIVE_TEXT,
  OPEN_CONNECTOR_GATE_TEXT,
  type AssistantRule,
  type CraftOperation,
  type PendingArtCraftCall,
  type PendingOpenConnectorCall,
} from "@thinnytt/shared";

/** Tool names that cause external, mutating, or desktop-automation side effects. */
const MUTATING_TOOLS = new Set<string>([
  "create_session",
  "delegate",
  "save_skill",
  "promote_learned_skill",
  "create_subagent",
  "thinny_save_command",
  "set_goal",
  "continue_session",
  "send_order",
  "close_session",
  "archive_session",
  "start_mission",
  "create_schedule",
  "delete_schedule",
  "set_schedule_enabled",
  "computer_open_url",
  "computer_open_app",
  "computer_click",
  "computer_click_element",
  "computer_type",
  "computer_key",
  "computer_scroll",
  "computer_batch",
  "computer_run_command",
  "linear_create_issue",
  "linear_update_issue",
  "linear_comment_issue",
  "notion_create_page",
  "notion_append",
  "n8n_run_webhook",
  "n8n_set_active",
  "composio_send_email",
  "composio_run",
  "browser_open",
  "browser_click",
  "browser_type",
  "vault_fill",
]);

/** The tool that runs an action of the OpenConnector catalog: what it modifies depends on the action it names. */
export const OPEN_CONNECTOR_RUN_TOOL = "openconnector_run_action";

/**
 * The tools that run something a catalog describes, an action of OpenConnector or a tool of a
 * Craft app: what they modify depends on what they name.
 */
const CATALOG_RUN_TOOLS: readonly string[] = [OPEN_CONNECTOR_RUN_TOOL, ARTCRAFT_CALL_TOOL];
/** The four tools of discovery of ArtCraft the chat of the assistant receives. */
const ARTCRAFT_TOOLS: readonly string[] = [ARTCRAFT_LIST_APPS, ARTCRAFT_FIND_TOOLS, ARTCRAFT_DESCRIBE_TOOL, ARTCRAFT_CALL_TOOL];

/** True for a tool that runs an action of a catalog: the layers of the policy weigh what it names. */
export function isCatalogRunTool(toolName: string): boolean {
  return CATALOG_RUN_TOOLS.includes(toolName);
}

/**
 * What the catalog of the runtime says an action does: it reads, it writes, or it destroys. Null
 * when the catalog was not asked, or said nothing (an older runtime, a runtime out of reach).
 */
export type OpenConnectorOperation = "read" | "write" | "destructive" | null;

/**
 * The first words of an action of OpenConnector that only reads. They decide when the catalog is
 * silent: an action whose first word is not one of these modifies, and a word that modifies
 * anywhere in the name wins over them ("get_or_create" creates).
 */
const READ_VERBS: ReadonlySet<string> = new Set([
  "get",
  "list",
  "search",
  "find",
  "fetch",
  "read",
  "query",
  "lookup",
  "describe",
  "retrieve",
  "check",
  "count",
  "view",
  "show",
  "preview",
  "download",
]);

/** The words that say an action of OpenConnector modifies, wherever they stand in its name. */
const MODIFYING_WORDS: ReadonlySet<string> = new Set([
  "accept",
  "add",
  "append",
  "apply",
  "approve",
  "archive",
  "assign",
  "attach",
  "block",
  "buy",
  "cancel",
  "clear",
  "clone",
  "close",
  "comment",
  "commit",
  "copy",
  "create",
  "decline",
  "delete",
  "deny",
  "deploy",
  "destroy",
  "detach",
  "disable",
  "dismiss",
  "drop",
  "duplicate",
  "edit",
  "enable",
  "erase",
  "execute",
  "export",
  "favorite",
  "fire",
  "flag",
  "flush",
  "follow",
  "fork",
  "generate",
  "grant",
  "import",
  "insert",
  "install",
  "invite",
  "launch",
  "lock",
  "mark",
  "merge",
  "move",
  "mute",
  "patch",
  "pay",
  "pin",
  "post",
  "publish",
  "purchase",
  "push",
  "put",
  "reject",
  "remove",
  "rename",
  "replace",
  "reply",
  "reset",
  "restore",
  "revoke",
  "run",
  "save",
  "send",
  "set",
  "share",
  "star",
  "start",
  "stop",
  "submit",
  "terminate",
  "toggle",
  "transfer",
  "trigger",
  "uninstall",
  "unlock",
  "unshare",
  "update",
  "upload",
  "upsert",
  "watch",
  "write",
]);

/** The rule of the owner that speaks of the connector itself, by any of its names in the two languages. */
const OPEN_CONNECTOR_DOMAIN = /\b(?:openconnector|open[ -]connector|connecteurs?|services?\s+externes?|outside\s+services?)\b/i;

export { OPEN_CONNECTOR_DESTRUCTIVE_TEXT, OPEN_CONNECTOR_GATE_TEXT };

/**
 * The words that keep the confirmation whatever the catalog says: an act that destroys, pays,
 * moves money or opens a door is asked about even on an action the catalog mislabels. Chosen on
 * the catalog of the runtime itself: fifty of its fifteen thousand reads carry one of them
 * ("get_deploy", "get_refund"). "Share" is left out: it also names a part of a whole.
 */
const ALWAYS_ASKED_WORDS: ReadonlySet<string> = new Set([
  "apply",
  "approve",
  "assign",
  "buy",
  "cancel",
  "charge",
  "clear",
  "close",
  "delete",
  "deploy",
  "destroy",
  "disable",
  "drop",
  "enable",
  "erase",
  "execute",
  "fire",
  "grant",
  "insert",
  "kill",
  "launch",
  "move",
  "pay",
  "payout",
  "publish",
  "purge",
  "push",
  "refund",
  "remove",
  "rename",
  "replace",
  "reset",
  "revoke",
  "send",
  "stop",
  "submit",
  "terminate",
  "toggle",
  "transfer",
  "truncate",
  "uninstall",
  "upsert",
  "wipe",
  "withdraw",
  "write",
]);

/**
 * Whether an action of OpenConnector modifies. The catalog of the runtime says what an action
 * does, and it is right far more often than a name: its word stands, under the net of the words
 * that are always asked about. When it is silent, the words of the name alone decide, so no
 * request is needed and nothing a service answers can sway it. What is not an action id modifies.
 */
export function openConnectorActionMutates(actionId: string, operation: OpenConnectorOperation = null): boolean {
  const dot = actionId.indexOf(".");
  if (dot < 0) return true;
  const words = actionId
    .slice(dot + 1)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return true;
  if (words.some((word) => ALWAYS_ASKED_WORDS.has(word))) return true;
  if (operation === "read") return false;
  if (operation === "write" || operation === "destructive") return true;
  if (words.some((word) => MODIFYING_WORDS.has(word))) return true;
  return !READ_VERBS.has(words[0]!);
}

/**
 * The words that say a tool of ArtCraft reads, wherever they stand in its name. Cut on the five
 * apps that publish no annotation: every read they list carries one, and none of their writes
 * carries one without a word that modifies. "Render", "preview" and "screenshot" are read on
 * their own, and write a file when a path is given (`craftToolOperation`).
 */
const CRAFT_READ_WORDS: ReadonlySet<string> = new Set([
  "list",
  "inspect",
  "get",
  "read",
  "query",
  "find",
  "search",
  "describe",
  "info",
  "show",
  "status",
  "summary",
  "capabilities",
  "parity",
  "measure",
  "render",
  "preview",
  "screenshot",
]);

/** The words that say a tool of ArtCraft modifies, on top of those two lists above. */
const CRAFT_WRITE_WORDS: ReadonlySet<string> = new Set([
  "open",
  "new",
  "draw",
  "paint",
  "trace",
  "cut",
  "paste",
  "fit",
  "weld",
  "align",
  "nest",
  "invoke",
  "input",
  "click",
  "drag",
  "key",
  "select",
]);

/**
 * The words that say a tool destroys what it touches. The hint of the helper says "destructive"
 * on almost every write in five apps (undo, a key pressed), so the stronger card of ThinnyTT
 * asks for one of these in the name, with the hint or without it.
 */
const CRAFT_DESTRUCTIVE_WORDS: ReadonlySet<string> = new Set([
  "delete",
  "remove",
  "erase",
  "clear",
  "wipe",
  "purge",
  "truncate",
  "destroy",
  "drop",
  "overwrite",
  "cut",
  "replace",
  "reset",
  "redact",
]);

/** The words of a name that writes a file when the tool takes a path. */
const CRAFT_FILE_WORDS: ReadonlySet<string> = new Set(["render", "preview", "screenshot", "export", "save", "write"]);

/** The words of the name of a tool, its prefix of app dropped: "pdfcraft.page_delete" gives "page" and "delete". */
function craftNameWords(name: string): string[] {
  const last = name.toLowerCase().split(".").pop() ?? "";
  return last.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * What a tool of a Craft app does: it reads, it writes, or it destroys. The helper says first, by
 * its annotation, and it is right far more often than a name (PdfCraft measures by adding an
 * annotation to the document). Two nets under it, cut on the 713 tools of the nineteen listings
 * of the eighteen helpers on 2026-12-26 (PdfCraft in both its modes):
 * - a name that produces a file writes when a path is given, whatever the annotation says
 *   (GridCraft declares a read where it saves a PNG to `path`; CADCraft, SoundCraft and
 *   StencilCraft publish no annotation and do the same);
 * - without an annotation, the name decides, and what is not surely a read modifies: a verb of
 *   reading, no word that modifies anywhere, and no file to write.
 * "Destructive" is said by a word of destruction in the name: the hint alone says it of a key
 * pressed. `takesPath` is read from the schema of the tool and from the arguments of the call.
 */
export function craftToolOperation(
  name: string,
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } | null,
  takesPath = false,
): CraftOperation {
  const words = craftNameWords(name);
  const modifies = words.some(
    (word) => MODIFYING_WORDS.has(word) || ALWAYS_ASKED_WORDS.has(word) || CRAFT_WRITE_WORDS.has(word),
  );
  const writesFile = takesPath && words.some((word) => CRAFT_FILE_WORDS.has(word));
  const destroys = words.some((word) => CRAFT_DESTRUCTIVE_WORDS.has(word));
  if (annotations?.destructiveHint === true && destroys) return "destructive";
  if (annotations?.readOnlyHint === true && !writesFile) return "read";
  if (annotations?.readOnlyHint === false) return "write";
  if (!modifies && !writesFile && words.some((word) => CRAFT_READ_WORDS.has(word))) return "read";
  return destroys ? "destructive" : "write";
}

/**
 * Whether a call modifies something outside the session. The tool decides; for the catalog of
 * OpenConnector the action it names, as the catalog says of it; for ArtCraft the tool it names,
 * as its helper says of it. A call that names it in another shape is taken as one that modifies,
 * since nothing says it reads.
 */
export function isMutatingCall(
  toolName: string,
  args: Record<string, unknown>,
  openConnectorOperation: OpenConnectorOperation = null,
  artcraftOperation: CraftOperation | null = null,
): boolean {
  if (toolName === OPEN_CONNECTOR_RUN_TOOL) {
    return typeof args.actionId !== "string" || openConnectorActionMutates(args.actionId, openConnectorOperation);
  }
  if (toolName === ARTCRAFT_CALL_TOOL) return artcraftOperation !== "read";
  return MUTATING_TOOLS.has(toolName);
}

/** Patterns expressing a hard prohibition ("never", "jamais", "interdit", "do not"). */
const DENY_CUES =
  /\b(?:ne\s+jamais|jamais|interdit|interdiction|ne\s+pas|refuse|bloquer?|never|forbid(?:den)?|do\s+not|don't|disallow|prohibit(?:ed)?)\b/i;

/** Patterns expressing mandatory confirmation ("ask first", "demande", "confirmer avant"). */
const CONFIRM_CUES =
  /\b(?:demande(?:r)?|confirme(?:r)?|confirmation|validation|valider|accord|avant\s+de|ask\s+(?:me\s+)?first|ask\s+before|confirm\s+before|require\s+approval|need\s+approval|check\s+with\s+me)\b/i;

/** Patterns expressing explicit autonomy ("sans demander", "go ahead", "without asking"). */
const AUTONOMY_CUES =
  /\b(?:sans\s+demander|automatiquement|vas-y|go\s+ahead|without\s+asking|auto-?approve)\b/i;

interface DomainMatcher {
  id: string;
  rulePattern: RegExp;
  tools: readonly string[];
  /** Optional regex matched against serialized action arguments (prompt, title, project, url, app). */
  argPattern?: RegExp;
  /**
   * Instead of a domain that the rule and the action may each enter by a different door: the rule
   * and the action must name the same one of these. A rule about Linear is not about GitHub issues.
   */
  sameWords?: readonly RegExp[];
}

const DOMAIN_MATCHERS: readonly DomainMatcher[] = [
  {
    id: "archive",
    rulePattern: /\b(?:archiver?|archive)\b/i,
    tools: ["archive_session"],
  },
  {
    id: "close",
    rulePattern: /\b(?:fermer?|cloturer?|close)\b/i,
    tools: ["close_session"],
  },
  {
    id: "delete_schedule",
    rulePattern:
      /\b(?:supprimer?|effacer?|delete|remove)\b.*\b(?:taches?|routines?|planifi\w*|schedules?)\b|\b(?:taches?|routines?|planifi\w*|schedules?)\b.*\b(?:supprimer?|effacer?|delete|remove)\b/i,
    tools: ["delete_schedule"],
  },
  {
    id: "schedule",
    rulePattern: /\b(?:taches?\s+planifi\w*|planifier?|routines?|schedules?)\b/i,
    tools: ["create_schedule", "delete_schedule", "set_schedule_enabled"],
  },
  {
    id: "computer_use",
    rulePattern:
      /\b(?:computer\s*use|ecran|cliquer?|click|taper|clavier|type|raccourci|navigateur|browser|ouvrir\s+(?:une\s+)?(?:app|url|page)|open\s+(?:app|url))\b/i,
    tools: [
      "computer_open_url",
      "computer_open_app",
      "computer_click",
      "computer_click_element",
      "computer_type",
      "computer_key",
      "computer_scroll",
      "computer_batch",
      "computer_run_command",
    ],
  },
  {
    id: "session",
    rulePattern: /\b(?:sessions?|agents?|claude|zcode|hermes|lancer\s+un\s+agent|start\s+(?:a\s+)?session)\b/i,
    tools: ["create_session", "continue_session", "send_order", "start_mission"],
  },
  {
    id: "email",
    rulePattern: /\b(?:e-?mails?|mails?|courriels?|outlook|messages?\s+externes?)\b/i,
    tools: [
      "create_session",
      "continue_session",
      "send_order",
      "create_schedule",
      "computer_type",
      "computer_click",
      "computer_click_element",
      "computer_batch",
    ],
    argPattern: /\b(?:e-?mails?|mails?|courriels?|outlook|envoyer|send|repondre|reply)\b/i,
  },
  {
    id: "payment_purchase",
    rulePattern:
      /\b(?:payer?|paiements?|acheter?|achats?|carte\s+bancaire|virement|pay(?:ment)?|purchase|buy|checkout|billing|stripe)\b/i,
    tools: [
      "create_session",
      "continue_session",
      "send_order",
      "create_schedule",
      "computer_click",
      "computer_click_element",
      "computer_type",
      "computer_batch",
    ],
    argPattern: /\b(?:payer?|paiements?|acheter?|achats?|checkout|stripe|virement|pay|purchase|buy)\b/i,
  },
  {
    // A tool that sends or triggers by itself: the rule needs no word in the arguments.
    id: "external_message",
    rulePattern: /\b(?:e-?mails?|mails?|courriels?|messages?\s+externes?|whatsapp|telegram|envoyer?|send)\b/i,
    tools: ["composio_send_email", "n8n_run_webhook"],
  },
  {
    // What writes into a tracker or a knowledge base: Linear, Notion, the Google services.
    id: "outside_write",
    rulePattern:
      /\b(?:linear|notion|tickets?|issues?|wiki|composio|gmail|google\s+(?:calendar|drive|agenda)|drive)\b/i,
    tools: [
      "linear_create_issue",
      "linear_update_issue",
      "linear_comment_issue",
      "notion_create_page",
      "notion_append",
      "composio_run",
    ],
  },
  {
    // The same for an action of OpenConnector, which can name any service: the rule covers it
    // when it names the service or the thing the action writes, in the words of its id.
    id: "outside_write_oc",
    rulePattern:
      /\b(?:linear|notion|tickets?|issues?|wiki|composio|gmail|google\s+(?:calendar|drive|agenda)|drive)\b/i,
    tools: CATALOG_RUN_TOOLS,
    sameWords: [
      /\blinear\b/i,
      /\bnotion\b/i,
      /\btickets?\b/i,
      /\bissues?\b/i,
      /\bwiki\b/i,
      /\bcomposio\b/i,
      /\bgmail\b/i,
      /\bgoogle\s+(?:calendar|drive|agenda)\b/i,
      /\bdrive\b/i,
    ],
  },
  {
    id: "workflow",
    rulePattern: /\b(?:workflows?|n8n|automatisations?|automations?)\b/i,
    tools: ["n8n_run_webhook", "n8n_set_active"],
  },
  {
    id: "workflow_oc",
    rulePattern: /\b(?:workflows?|n8n|automatisations?|automations?)\b/i,
    tools: CATALOG_RUN_TOOLS,
    argPattern: /\b(?:workflows?|n8n|automations?|scenario)\b/i,
  },
  {
    // A rule about the connector itself covers every action of OpenConnector that modifies.
    id: "openconnector",
    rulePattern: OPEN_CONNECTOR_DOMAIN,
    tools: [OPEN_CONNECTOR_RUN_TOOL],
  },
  {
    // The same for a call of ArtCraft: a rule about the apps themselves covers every call, the
    // reads of the four tools of discovery included, since the owner who never touches the family
    // meant its reads too. The bare word "craft" is left out: it names other things.
    id: "artcraft",
    rulePattern: /\b(?:artcraft|art\s*craft|crafting\s+apps?|(?:apps?|applis?|applications?)\s+craft)\b/i,
    tools: ARTCRAFT_TOOLS,
  },
  {
    // An action of OpenConnector that sends or publishes: the rule names the act, and the id of
    // the action carries its verb, read as words.
    id: "openconnector_message",
    rulePattern: /\b(?:e-?mails?|mails?|courriels?|messages?\s+externes?|whatsapp|telegram|envoyer?|publier?|send|publish|post)\b/i,
    tools: CATALOG_RUN_TOOLS,
    argPattern: /\b(?:e-?mails?|mails?|courriels?|outlook|envoyer|repondre|reply|send|post|publish|message|whatsapp|telegram)\b/i,
  },
  {
    // An action of OpenConnector that moves money: its id names the service or the act. A tool of
    // ArtCraft is read the same way: by the words of its name.
    id: "openconnector_payment",
    rulePattern: /\b(?:payer?|paiements?|acheter?|achats?|carte\s+bancaire|virement|pay(?:ment)?|purchase|buy|checkout|billing|stripe|refund)\b/i,
    tools: CATALOG_RUN_TOOLS,
    argPattern: /\b(?:payer?|paiements?|achats?|checkout|stripe|virement|pay|payment|purchase|buy|refund|invoice|billing|transfer)\b/i,
  },
  {
    id: "isolated_browser",
    rulePattern:
      /\b(?:navigateur\s+isole?|isolated\s+browser|browser|navigateur|cliquer?|click|taper?|saisir?|coffre[-\s]?fort|vault|mot\s+de\s+passe|password)\b/i,
    tools: ["browser_open", "browser_click", "browser_type", "vault_fill"],
  },
  {
    id: "git_push_deploy",
    rulePattern:
      /\b(?:git\s+push|force\s+push|pousser\s+sur|deployer?|deploiement|deploy|production|prod|publier?|publish|release)\b/i,
    tools: ["create_session", "continue_session", "send_order", "start_mission", "create_schedule"],
    argPattern: /\b(?:git\s+push|push|deploy|deployer|deploiement|production|prod|publish|publier|release)\b/i,
  },
  {
    // The same for an action of OpenConnector: an id says "deployment" where a prompt says "deploy".
    id: "git_push_deploy_oc",
    rulePattern:
      /\b(?:git\s+push|force\s+push|pousser\s+sur|deployer?|deploiement|deploy|production|prod|publier?|publish|release)\b/i,
    tools: CATALOG_RUN_TOOLS,
    argPattern: /\b(?:git\s+push|push|deploy\w*|deployer|deploiement|production|prod|publier?|publish|release)\b/i,
  },
  {
    id: "delete_files",
    rulePattern: /\b(?:supprimer?|effacer?|rm\s+-rf|delete|drop\s+table|detruire)\b/i,
    tools: ["create_session", "continue_session", "send_order", "start_mission", "delete_schedule", ...CATALOG_RUN_TOOLS],
    argPattern: /\b(?:supprimer?|effacer?|rm\s+-rf|delete|drop|detruire|wipe|purge)\b/i,
  },
];

const STOPWORDS = new Set([
  "avec",
  "dans",
  "pour",
  "sans",
  "tout",
  "tous",
  "toute",
  "toutes",
  "plus",
  "moins",
  "jamais",
  "toujours",
  "avant",
  "apres",
  "demander",
  "demande",
  "confirmer",
  "confirme",
  "confirmation",
  "validation",
  "valider",
  "interdit",
  "refuser",
  "action",
  "actions",
  "never",
  "always",
  "before",
  "after",
  "first",
  "please",
  "must",
  "should",
  "without",
  "asking",
  "confirm",
  "approval",
  "require",
  "block",
  "forbid",
  "allow",
  "rule",
  "regle",
  "agent",
  "agents",
  "assistant",
  "thinny",
  "session",
  "sessions",
  "projet",
  "projets",
  "project",
  "projects",
  "tache",
  "taches",
  "routine",
  "routines",
  "schedule",
  "schedules",
  "prompt",
  "title",
  "fichier",
  "fichiers",
  "cette",
  "ceci",
  "cela",
  "comme",
  "dont",
  "from",
  "that",
  "this",
  "with",
  "into",
  "about",
  "when",
  "then",
  "only",
]);

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Flattens only argument values (not JSON keys like "session" or "prompt") for target matching. */
function collectArgValues(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
  } else if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value));
  } else if (Array.isArray(value)) {
    for (const item of value) collectArgValues(item, out);
  } else if (value && typeof value === "object") {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectArgValues(val, out);
    }
  }
}

function serializeArgs(args: Record<string, unknown>): string {
  const parts: string[] = [];
  collectArgValues(args, parts);
  return fold(parts.join(" "));
}

/** The action a call names, as words: a rule reads "send" in "send_email", "delete" in "page_delete". */
function actionWords(toolName: string, args: Record<string, unknown>): string {
  const spelledOf = (value: string): string => {
    // A name in camelCase is two words to a rule: "listRepos" is read as "list repos".
    const spelled = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
    return ` ${fold(spelled).replace(/[^a-z0-9]+/g, " ")}`;
  };
  if (toolName === ARTCRAFT_CALL_TOOL && typeof args.tool === "string") return spelledOf(args.tool);
  if (toolName !== OPEN_CONNECTOR_RUN_TOOL || typeof args.actionId !== "string") return "";
  return spelledOf(args.actionId);
}

/**
 * The names a call of ArtCraft spells for its tool: a rule that writes one of them stops that
 * tool, as a rule that writes "computer_type" stops that tool. Nothing for any other tool.
 */
function craftToolNames(toolName: string, args: Record<string, unknown>): string[] {
  if (toolName !== ARTCRAFT_CALL_TOOL || typeof args.tool !== "string") return [];
  const tool = fold(args.tool).trim();
  const app = typeof args.app === "string" ? fold(args.app).trim() : "";
  if (!/^[a-z0-9][a-z0-9._-]{1,}$/.test(tool)) return [];
  const names = [tool];
  if (/^[a-z0-9][a-z0-9_-]{1,}$/.test(app)) names.push(`${app}.${tool}`, `${app} ${tool}`, `${app}_${tool}`);
  return names;
}

/** Extracts distinctive target tokens (project names, domains, tool names) from a rule. */
function distinctiveRuleTokens(foldedRule: string): string[] {
  const words = foldedRule.match(/[a-z0-9._-]{4,}/g) ?? [];
  return words.filter((w) => !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

/** A name as a whole segment of a folded text: its hyphens and underscores also read as spaces. */
function namesInRule(name: string, foldedRule: string): boolean {
  const spelled = name
    .split(/[-_]+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[-_\\s]+");
  return new RegExp(`(?:^|[^a-z0-9])${spelled}(?:$|[^a-z0-9])`).test(foldedRule);
}

/**
 * The service an action of OpenConnector names, or the app a call of ArtCraft names, when its
 * name has two characters at least.
 */
function serviceOfAction(toolName: string, args: Record<string, unknown>): string | null {
  if (toolName === OPEN_CONNECTOR_RUN_TOOL && typeof args.actionId === "string") {
    const service = args.actionId.slice(0, args.actionId.indexOf("."));
    return /^[a-z0-9][a-z0-9_-]+$/.test(service) ? service : null;
  }
  if (ARTCRAFT_TOOLS.includes(toolName) && typeof args.app === "string") {
    return /^[a-z0-9][a-z0-9_-]+$/.test(args.app) ? args.app : null;
  }
  return null;
}

function ruleMatchesAction(
  foldedRule: string,
  toolName: string,
  foldedArgs: string,
  service: string | null = null,
  readsCatalogAction = false,
  targetArgs: string = foldedArgs,
  /** What a call of ArtCraft spells for its tool; empty for any other tool. */
  named: readonly string[] = [],
): boolean {
  // 1. Direct tool name mention (e.g. "Never run computer_type" or "Ask before archive_session")
  const actionTool = toolName === "delegate" ? "create_session"
    : toolName === "set_goal" ? "send_order"
    : toolName === "thinny_save_command" ? "create_command"
    : toolName;
  if (foldedRule.includes(toolName.toLowerCase()) || foldedRule.includes(actionTool.toLowerCase())) return true;
  // The tool a call of ArtCraft names is read the same way, as a whole name.
  if (named.some((spell) => namesInRule(spell, foldedRule))) return true;

  // 2. Semantic domain matchers (checked against tool + optional argument pattern)
  for (const domain of DOMAIN_MATCHERS) {
    // A read of the OpenConnector catalog is matched by a rule that needs no word in the action:
    // a rule about an act (sending, deploying, deleting) is about what changes, and a read changes
    // nothing. What stops a read names it: its service, its connector, a target of its input.
    if (readsCatalogAction && (domain.argPattern || domain.sameWords)) continue;
    if (!domain.rulePattern.test(foldedRule)) continue;
    if (!domain.tools.includes(actionTool)) continue;
    if (domain.sameWords) {
      if (domain.sameWords.some((word) => word.test(foldedRule) && word.test(foldedArgs))) return true;
      continue;
    }
    if (!domain.argPattern) return true;
    if (domain.argPattern.test(foldedArgs)) return true;
  }

  // 3. Explicit target token match (e.g. project name "billing-api" or domain "bank.example.com").
  //    On a read of the catalog, the targets are its input alone: the words of its id are the act.
  if (targetArgs.length > 2) {
    const tokens = distinctiveRuleTokens(foldedRule);
    for (const token of tokens) {
      if (token.length < 5) continue;
      if (
        /^(?:envoyer|lancer|ouvrir|ecrire|creer|faire|changer|modifier|send|open|write|create|change|modify|start|launch)$/.test(
          token,
        )
      ) {
        continue;
      }
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(targetArgs)) {
        return true;
      }
    }
  }

  // 4. The service an action of OpenConnector names, or the app a call of ArtCraft names, as a
  //    whole word of the rule, even when its name is too short for a target: "n8n", "aws" or
  //    "s3" are services like any other. The hyphen of an id is also read as a space.
  if (service && namesInRule(service, foldedRule)) return true;

  return false;
}

export type PolicyDecision =
  | { decision: "allow" }
  | { decision: "deny"; rule: AssistantRule; reason: string }
  | { decision: "confirm"; rule: AssistantRule; reason: string };

/**
 * Evaluates active owner rules deterministically on the server before executing a tool.
 * - Hard prohibition rules ("never", "jamais", "interdit") always win with a server refusal.
 * - Confirmation rules ("approval" category or ask before / "sans demander") require explicit confirmation.
 * - Pure read-only tools are never blocked. An action of the OpenConnector catalog that reads is
 *   one, with one difference: a hard prohibition still reaches it, since the owner who never
 *   touches a service meant its reads too. A call of ArtCraft that reads, and its three tools of
 *   discovery, are read the same way: by the app, by the family, by a target of their input.
 */
export function evaluateOwnerPolicy(input: {
  toolName: string;
  args: Record<string, unknown>;
  rules: readonly AssistantRule[];
  standingInstruction?: string;
  /** What the catalog of the runtime says the OpenConnector action named does, when it was asked. */
  openConnectorOperation?: OpenConnectorOperation;
  /** What the helper of a Craft app says the tool named does, when it was asked. Null modifies. */
  artcraftOperation?: CraftOperation | null;
}): PolicyDecision {
  const { toolName, args, rules } = input;
  const mutating = isMutatingCall(toolName, args, input.openConnectorOperation, input.artcraftOperation ?? null);
  // A read of a catalog is stopped by a hard prohibition alone. The three tools of discovery of
  // ArtCraft are reads of it too: the first call of a tool starts the helper of the app.
  const readOfCatalog = !mutating && (isCatalogRunTool(toolName) || ARTCRAFT_TOOLS.includes(toolName));
  if (!mutating && !readOfCatalog) {
    return { decision: "allow" };
  }

  const enabled = rules.filter((r) => r.enabled && r.text.trim().length > 0);
  if (enabled.length === 0) {
    return { decision: "allow" };
  }

  const foldedArgs = serializeArgs(args) + actionWords(toolName, args);
  const service = serviceOfAction(toolName, args);
  const named = craftToolNames(toolName, args);
  // The targets a rule may name in what a call carries. On a read of a catalog, they are its
  // input alone: the words of an id are the act ("list_tickets"), not something to protect.
  const carried: Record<string, unknown> = { ...args };
  if (readOfCatalog) {
    delete carried.actionId;
    delete carried.app;
    delete carried.tool;
  }
  const targetArgs = readOfCatalog ? serializeArgs(carried) : foldedArgs;

  // Pass 1: Hard prohibitions ("never" / "jamais" / "interdit") always take precedence.
  for (const rule of enabled) {
    const foldedRule = fold(rule.text);
    if (!DENY_CUES.test(foldedRule)) continue;
    // "Ne jamais envoyer sans demander" is a confirmation gate, not a permanent ban.
    if (
      /\b(?:sans\s+(?:mon\s+)?(?:accord|demander|confirmation)|without\s+(?:asking|my\s+approval|confirmation))\b/i.test(
        foldedRule,
      )
    ) {
      continue;
    }
    if (ruleMatchesAction(foldedRule, toolName, foldedArgs, service, readOfCatalog, targetArgs, named)) {
      return {
        decision: "deny",
        rule,
        reason: `Blocked by owner rule: "${rule.text}"`,
      };
    }
  }

  // Nothing else stops a read: a rule that asks before a change asks before none here.
  if (!mutating) return { decision: "allow" };

  // Pass 2: Confirmation gates ("approval" category or explicit ask-first / sans-demander phrasing).
  for (const rule of enabled) {
    const foldedRule = fold(rule.text);
    const hasNegatedAutonomy =
      DENY_CUES.test(foldedRule) &&
      /\b(?:sans\s+(?:mon\s+)?(?:accord|demander|confirmation)|without\s+(?:asking|my\s+approval|confirmation))\b/i.test(
        foldedRule,
      );
    // An autonomy rule ("tu peux ... sans demander") explicitly allows without asking.
    if (rule.category === "autonomy" && AUTONOMY_CUES.test(foldedRule) && !hasNegatedAutonomy) {
      continue;
    }
    const isApprovalGate =
      rule.category === "approval" ||
      hasNegatedAutonomy ||
      (CONFIRM_CUES.test(foldedRule) && !AUTONOMY_CUES.test(foldedRule));
    if (!isApprovalGate) continue;
    if (ruleMatchesAction(foldedRule, toolName, foldedArgs, service, false, foldedArgs, named)) {
      return {
        decision: "confirm",
        rule,
        reason: `Confirmation required by owner rule: "${rule.text}"`,
      };
    }
  }

  return { decision: "allow" };
}

/**
 * The hard prohibitions that reach a call of ArtCraft whatever its tool does: by the app, by the
 * family, by a target of its input, by the name of its tool. Read before the helper is asked what
 * the tool does, so that an app the owner forbade is never started to be asked.
 */
export function craftProhibitionOf(input: {
  toolName: string;
  args: Record<string, unknown>;
  rules: readonly AssistantRule[];
}): PolicyDecision {
  return evaluateOwnerPolicy({ ...input, artcraftOperation: "read" });
}

/**
 * The confirmation ThinnyTT asks before a tool, whatever the rules say. Nobody curated the actions
 * of OpenConnector nor the tools of the Craft apps, so one that modifies waits for a yes until the
 * owner allows them without asking in the settings, and nowhere else. A rule lifts nothing here:
 * the assistant writes the rules itself (add_rule), so a rule that opened this door would be one
 * it could open for itself.
 */
export function builtInToolGate(
  toolName: string,
  args: Record<string, unknown>,
  options: {
    openConnectorMutatingAllowed: boolean;
    openConnectorOperation?: OpenConnectorOperation;
    artcraftMutatingAllowed?: boolean;
    artcraftOperation?: CraftOperation | null;
  },
): { decision: "allow" } | { decision: "confirm"; text: string } {
  if (toolName === ARTCRAFT_CALL_TOOL) {
    if (options.artcraftMutatingAllowed || !isMutatingCall(toolName, args, null, options.artcraftOperation ?? null)) {
      return { decision: "allow" };
    }
    // A tool whose name says it destroys says so on the card: it is not the same yes to give.
    return {
      decision: "confirm",
      text: options.artcraftOperation === "destructive" ? ARTCRAFT_DESTRUCTIVE_TEXT : ARTCRAFT_GATE_TEXT,
    };
  }
  if (
    toolName !== OPEN_CONNECTOR_RUN_TOOL ||
    options.openConnectorMutatingAllowed ||
    !isMutatingCall(toolName, args, options.openConnectorOperation)
  ) {
    return { decision: "allow" };
  }
  // An action the catalog calls destructive says so on the card: it is not the same yes to give.
  const text = options.openConnectorOperation === "destructive" ? OPEN_CONNECTOR_DESTRUCTIVE_TEXT : OPEN_CONNECTOR_GATE_TEXT;
  return { decision: "confirm", text };
}

/**
 * What a waiting call of ArtCraft carries, for the card that asks for a yes: the owner sees the
 * app, the tool, the folder and the input that will run, read from the very arguments kept for
 * the confirmation. Any other tool shows none of it here.
 */
export function artcraftCallOf(toolName: string, args: Record<string, unknown>): PendingArtCraftCall | null {
  if (toolName !== ARTCRAFT_CALL_TOOL) return null;
  const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
  return {
    app: text(args.app),
    tool: text(args.tool),
    root: text(args.root),
    input: args.arguments ?? null,
  };
}

/**
 * What a waiting call of OpenConnector carries, for the card that asks for a yes: the owner sees
 * the action, the account and the input that will run, read from the very arguments kept for the
 * confirmation. Any other tool shows none of it here.
 */
export function openConnectorCallOf(toolName: string, args: Record<string, unknown>): PendingOpenConnectorCall | null {
  if (toolName !== OPEN_CONNECTOR_RUN_TOOL) return null;
  return {
    actionId: typeof args.actionId === "string" ? args.actionId : null,
    connectionName: typeof args.connectionName === "string" && args.connectionName.trim() ? args.connectionName : null,
    input: args.input ?? null,
  };
}

/**
 * Computes a normalized SHA-256 content fingerprint for scheduled task output comparison
 * ("only notify when something changes"). Strips volatile whitespace and ISO timestamps
 * so identical status reports hash identically across runs.
 */
export function computeOutputFingerprint(raw: string): string {
  const normalized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?\b/g, "<ts>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}
