/**
 * The two lanes of a reply. A short order or a simple question is answered by a light, fast
 * model; code, architecture and long reasonings go to the deep model the settings chose. The
 * decision is read from the words of the order alone, in well under fifty milliseconds.
 */
import { foldSpoken } from "./assistant-confirmation";

/** Which lane a reply takes. */
export type ReplyPath = "fast" | "deep";

/** What the words of the order say it is, kept for the logs. */
export type ReplyIntent =
  | "command"
  | "greeting"
  | "thanks"
  | "confirmation"
  | "smalltalk"
  | "weather"
  | "time"
  | "joke"
  | "code"
  | "analysis"
  | "long-form"
  | "unknown";

export interface RouteDecision {
  path: ReplyPath;
  intent: ReplyIntent;
  /** High when a rule matched, low when only the absence of rules decided. */
  confidence: "high" | "low";
  /** "heuristic" for the words alone, "llm" when a short model call had the last word. */
  via: "heuristic" | "llm";
  /** What the classification itself cost, in milliseconds. */
  classifyMs: number;
}

/** How a short classification call is made, when the heuristics are unsure and it is enabled. */
export interface LlmClassifyFallback {
  enabled: boolean;
  /** One question to a model, without tools: answers "fast" or "deep". */
  ask: (system: string, user: string, maxTokens: number) => Promise<string | null>;
  /** How long the call may hold the reply. Default 800 ms. */
  timeoutMs?: number;
}

const FALLBACK_TIMEOUT_MS = 800;
const FALLBACK_MAX_TOKENS = 4;

const FALLBACK_SYSTEM =
  "You route a user message between two models. Answer with one word only: \"fast\" for greetings," +
  " small talk, confirmations and short simple questions; \"deep\" for code, architecture," +
  " analysis and multi-step reasoning.";

/** A reply this long is a briefing, whatever verb it starts with: the deep model reads it. */
const LONG_FORM_CHARS = 240;
const LONG_FORM_WORDS = 40;
/** Past this, a sentence is no longer small talk. */
const SHORT_WORDS = 12;

// The words that open the orders the assistant already answers without a model, and the short
// ones it launches: they keep the fast lane, task attached.
const COMMAND_START =
  /^(?:statut|status|lance|lances|lancer|demarre|start|launch|run|ouvre|open|liste|list|montre|show|affiche|continue|reprends|resume|archive|ferme|close|stop|arrete|cree|create|valide|approuve|approve|refuse|rejette|deny|reject|annule|pause|reactive)\b/i;

const GREETING_START =
  /^(?:bonjour|bonsoir|salut|coucou|hello|hi|hey|yo|good\s+(?:morning|afternoon|evening))\b/i;
const THANKS = /\b(?:merci|thank\s+you|thanks|thx)\b/i;
const HOW_ARE_YOU = /\b(?:ca\s+va|comment\s+(?:vas|allez|tu\s+vas)|how\s+are\s+you|comment\s+tu\s+portes)\b/i;
const BARE_ANSWER =
  /^(?:oui|non|ok|okay|d\s*accord|dacc|vas\s*-?\s*y|allez\s*-?\s*y|ca\s+marche|entendu|parfait|c\s*est\s+bon|yes|no|nope|yeah|yep|sure|go|agreed|all\s*right|alright|fine)\s*[!.?]*$/i;
const WEATHER = /\b(?:meteo|weather|temperature|previsions?|forecast|pleuvoir|raining|il\s+fait)\b/i;
const TIME = /\b(?:quelle\s+heure|what\s+time|the\s+time|quelle\s+date|what\s+date|on\s+est\s+quel\s+jour|today\s+date)\b/i;
const JOKE = /\b(?:blague|blagues|joke|jokes|fais\s+-?\s*moi\s+rire|make\s+me\s+laugh|dr[oa]le)\b/i;

// The work that wants the model that reasons: writing and reading code, comparing, designing.
const CODE_SIGNALS =
  /\b(?:code|coder|fonction|function|bug|bogue|debog\w*|debug|refactor\w*|architect\w*|api|sql|regex|algorithme|compile|typescript|python|react|composant|component|classe|script|impl[ée]ment\w*|unitaire)\b/i;
const ANALYSIS_SIGNALS =
  /\b(?:analy[sz]\w*|compar\w*|explique(?:r|-moi)?\w*|explain|pourquoi|why|raisonn\w*|reason\w*|etapes?\s+par\s+etape|step\s+by\s+step|multi\s*-?\s*etapes|strategie|strategy|pros\s+and\s+cons|avantages\s+et\s+inconv[ée]nients|synth(?:[èe]se|es\w*)|r[ée]sum\w*|r[ée]dige\w*|draft|plan\s+d\s*action|roadmap|migration|performance|optimi[sz]\w*|archi)\b/i;

function wordCount(spoken: string): number {
  return spoken ? spoken.split(" ").length : 0;
}

/**
 * Which lane the order takes, from its words alone. The rules run in order: the first that says
 * something decides, so a launch command stays fast even when its briefing says "architecture",
 * and a long briefing goes deep even when it opens on "lance".
 */
export function classifyReplyPath(text: string): RouteDecision {
  const started = performance.now();
  const decision = (path: ReplyPath, intent: ReplyIntent): RouteDecision => ({
    path,
    intent,
    confidence: "high",
    via: "heuristic",
    classifyMs: performance.now() - started,
  });

  const spoken = foldSpoken(text);
  if (!spoken) {
    return { ...decision("deep", "unknown"), confidence: "low" };
  }
  if (spoken.startsWith("/")) return decision("fast", "command");
  if (BARE_ANSWER.test(spoken)) return decision("fast", "confirmation");

  const words = wordCount(spoken);
  if (text.length >= LONG_FORM_CHARS || words >= LONG_FORM_WORDS) {
    return decision("deep", "long-form");
  }

  if (words <= SHORT_WORDS && (GREETING_START.test(spoken) || THANKS.test(spoken) || HOW_ARE_YOU.test(spoken))) {
    return decision("fast", GREETING_START.test(spoken) ? "greeting" : THANKS.test(spoken) ? "thanks" : "smalltalk");
  }
  if (COMMAND_START.test(spoken)) return decision("fast", "command");
  if (CODE_SIGNALS.test(spoken)) return decision("deep", "code");
  if (ANALYSIS_SIGNALS.test(spoken)) return decision("deep", "analysis");

  if (WEATHER.test(spoken)) return decision("fast", "weather");
  if (TIME.test(spoken)) return decision("fast", "time");
  if (JOKE.test(spoken)) return decision("fast", "joke");

  // Short and nothing special: small talk. Longer and nothing special: the deep model, and the
  // fallback below may be asked what the words did not say.
  if (words <= SHORT_WORDS) return decision("fast", "smalltalk");
  return { ...decision("deep", "unknown"), confidence: "low" };
}

/** Reads one word of answer, "fast" or "deep", in whatever sentence carries it. */
function parseFallbackAnswer(answer: string): ReplyPath | null {
  const spoken = foldSpoken(answer);
  if (/^fast\b|fast$/.test(spoken)) return "fast";
  if (/^deep\b|deep$/.test(spoken)) return "deep";
  return null;
}

/**
 * The lane of the order, with a short model call when the heuristics are unsure. A confident
 * heuristic decides alone; an unsure one may ask one question, within a tight timeout, and
 * keeps its own answer when the model says nothing usable.
 */
export async function resolveReplyPath(text: string, fallback?: LlmClassifyFallback): Promise<RouteDecision> {
  const heuristic = classifyReplyPath(text);
  if (!fallback?.enabled || heuristic.confidence === "high") return heuristic;

  const timeoutMs = fallback.timeoutMs ?? FALLBACK_TIMEOUT_MS;
  try {
    const asked = fallback.ask(FALLBACK_SYSTEM, text.slice(0, 500), FALLBACK_MAX_TOKENS);
    const answered =
      timeoutMs > 0
        ? await Promise.race([
            asked,
            new Promise<null>((resolve) => {
              const timer = setTimeout(() => resolve(null), timeoutMs);
              timer.unref?.();
            }),
          ])
        : await asked;
    const path = answered === null ? null : parseFallbackAnswer(answered);
    if (path) return { ...heuristic, path, via: "llm" };
  } catch {
    // A fallback that fails leaves the heuristic in place.
  }
  return heuristic;
}

/**
 * The light model each provider lends to the fast lane, when the environment does not name one.
 * A provider nothing is known about keeps one model for both lanes: a wrong name would refuse
 * every short order, a single heavier model only answers them slower.
 */
const FAST_MODEL_DEFAULTS: Readonly<Record<string, string>> = {
  anthropic: "claude-haiku-4-5",
  openai: "gpt-4o-mini",
  zai: "glm-4.5-air",
  "zai-coding-plan": "glm-4.5-air",
};

export interface ModelRouteConfig {
  /** The provider the chat route picked, as in the LLM_PROVIDERS table. */
  providerId: string;
  /** The model the settings chose for the chat, defaults already applied by the chat route. */
  model: string;
  /** Defaults to process.env; given whole for the tests. */
  env?: Record<string, string | undefined>;
}

/**
 * The names of the two models, from the one place they come from: THINNY_FAST_MODEL and
 * THINNY_DEEP_MODEL first, then the light default of the provider, then the model of the
 * settings for both lanes.
 */
export function resolveModels(config: ModelRouteConfig): { fastModel: string; deepModel: string } {
  const env = config.env ?? process.env;
  const deepModel = env.THINNY_DEEP_MODEL?.trim() || config.model;
  const fastModel = env.THINNY_FAST_MODEL?.trim() || FAST_MODEL_DEFAULTS[config.providerId] || deepModel;
  return { fastModel, deepModel };
}
