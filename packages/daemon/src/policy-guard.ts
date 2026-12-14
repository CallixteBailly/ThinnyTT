/**
 * Server-side owner policy enforcement & scheduled output fingerprinting, inspired by Nod's
 * principle that "policy lives in the server, not the prompt" (`trust-jev-policy.ts`,
 * `owner-instructions.ts`, and `schedules.ts` watch change-suppression).
 *
 * Pure deterministic logic: zero network calls, zero LLM calls, impossible for a model to bypass.
 */
import { createHash } from "node:crypto";
import type { AssistantRule } from "@thinnytt/shared";

/** Tool names that cause external, mutating, or desktop-automation side effects. */
const MUTATING_TOOLS = new Set<string>([
  "create_session",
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
    id: "workflow",
    rulePattern: /\b(?:workflows?|n8n|automatisations?|automations?)\b/i,
    tools: ["n8n_run_webhook", "n8n_set_active"],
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
    id: "delete_files",
    rulePattern: /\b(?:supprimer?|effacer?|rm\s+-rf|delete|drop\s+table|detruire)\b/i,
    tools: ["create_session", "continue_session", "send_order", "start_mission", "delete_schedule"],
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
  "jarvis",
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

/** Extracts distinctive target tokens (project names, domains, tool names) from a rule. */
function distinctiveRuleTokens(foldedRule: string): string[] {
  const words = foldedRule.match(/[a-z0-9._-]{4,}/g) ?? [];
  return words.filter((w) => !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

function ruleMatchesAction(foldedRule: string, toolName: string, foldedArgs: string): boolean {
  // 1. Direct tool name mention (e.g. "Never run computer_type" or "Ask before archive_session")
  if (foldedRule.includes(toolName.toLowerCase())) return true;

  // 2. Semantic domain matchers (checked against tool + optional argument pattern)
  for (const domain of DOMAIN_MATCHERS) {
    if (!domain.rulePattern.test(foldedRule)) continue;
    if (!domain.tools.includes(toolName)) continue;
    if (!domain.argPattern) return true;
    if (domain.argPattern.test(foldedArgs)) return true;
  }

  // 3. Explicit target token match (e.g. project name "billing-api" or domain "bank.example.com")
  if (foldedArgs.length > 2) {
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
      if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(foldedArgs)) {
        return true;
      }
    }
  }

  return false;
}

export type PolicyDecision =
  | { decision: "allow" }
  | { decision: "deny"; rule: AssistantRule; reason: string }
  | { decision: "confirm"; rule: AssistantRule; reason: string };

/**
 * Evaluates active owner rules deterministically on the server before executing a tool.
 * - Hard prohibition rules ("never", "jamais", "interdit") always win with a server refusal.
 * - Confirmation rules ("approval" category or "ask before" / "sans demander") require explicit confirmation.
 * - Pure read-only tools are never blocked.
 */
export function evaluateOwnerPolicy(input: {
  toolName: string;
  args: Record<string, unknown>;
  rules: readonly AssistantRule[];
  standingInstruction?: string;
}): PolicyDecision {
  const { toolName, args, rules } = input;
  if (!MUTATING_TOOLS.has(toolName)) {
    return { decision: "allow" };
  }

  const enabled = rules.filter((r) => r.enabled && r.text.trim().length > 0);
  if (enabled.length === 0) {
    return { decision: "allow" };
  }

  const foldedArgs = serializeArgs(args);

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
    if (ruleMatchesAction(foldedRule, toolName, foldedArgs)) {
      return {
        decision: "deny",
        rule,
        reason: `Blocked by owner rule: "${rule.text}"`,
      };
    }
  }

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
    if (ruleMatchesAction(foldedRule, toolName, foldedArgs)) {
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
