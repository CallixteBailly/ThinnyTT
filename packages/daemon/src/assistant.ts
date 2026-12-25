import { ASSISTANT_AUTHOR_SCHEMAS, THINNY_CHANNEL_TOOL_NAMES } from "./thinny-tools";
import { handleThinnyAdminTool } from "./thinny-admin-handlers";
import { marketplaceInput } from "./marketplace-routes";
import type { MarketplaceInstallInput } from "@thinnytt/shared";
import {
  countActions,
  isGuideOrder,
  isReadOnlyAgent,
  isSessionVisibleInSlime,
  matchLocalCommand,
  normalizeRuleCategory,
  readinessSentence,
  readinessSettingsUrl,
  type AgentType,
  type AssistantActionResult,
  type AssistantMessage,
  type AssistantMission,
  type AssistantSpeakPayload,
  type LanguageCode,
  type LocalCommandMatch,
  type MissionStep,
  type PendingProposal,
  type ProjectRecord,
  type ReadinessCheckId,
  type ResolvedLanguage,
  type ScheduleRecord,
  type ScheduleTiming,
  type SessionRecord,
  type ThinnySettings,
  type VoiceRequestMeta,
  type WorkStage,
} from "@thinnytt/shared";
import { summarizeTurnOutput, truncateSummary } from "./adapters/types";
import {
  FACT_EXTRACTION_DELAY_MS,
  FACT_EXTRACTION_PROMPT,
  MEMORY_MAX_PENDING,
  MEMORY_NOTES_MAX_FACTS,
  buildConversationHistory,
  buildDynamicPrompt,
  buildStablePrompt,
  extractionRequest,
  factExchange,
  foldFact,
  parseFactUpdate,
  type ChatTurn,
} from "./assistant-memory";
import {
  FOLLOW_UP_MAX_TOKENS,
  followUpRequest,
  followUpSystemPrompt,
  type AssistantFollowUps,
} from "./assistant-followups";
import { shownCommand } from "./computer-use-command";
import {
  CONFIRMATION_TTL_MS,
  agreementAtStart,
  describeTimingWords,
  isBareAgreement,
  isConfirmationExpired,
} from "./assistant-confirmation";
import { buildUsageReport, monthRange } from "./usage-report";
import {
  builtInToolGate,
  evaluateOwnerPolicy,
  OPEN_CONNECTOR_RUN_TOOL,
  openConnectorCallOf,
  type OpenConnectorOperation,
} from "./policy-guard";
import type { IntegrationTools } from "./integrations";
import { AUTOMATION_SCHEMAS, prepareAutomationTool } from "./automation-tools";
import { computerBatchFromTool, computerRequestFromTool, computerUseToolSchemas } from "./computer-use-tools";
import { getGitDiff } from "./git";
import { compatKeyOrigin, defaultProviderForCompatKey, type CompatKeyOrigin } from "./llm-keys";
import { LLM_PROVIDERS } from "./llm-providers";
import { buildByokPlan, MemoryByokKeyStore, type ByokKeyStore, type ByokPlan, type ByokRouteCandidate } from "./byok";
import type { AgentModelRoute } from "./thinny-agent/types";
import { createLlmClient, type LlmChatMessage, type LlmToolSpec } from "./llm-client";
import { resolveModels, resolveReplyPath, type LlmClassifyFallback, type RouteDecision } from "./model-router";
import {
  CHAT_TURN_MAX_TOKENS,
  answerIsCut,
  answerIsEmpty,
  closingInstruction,
  closingReport,
  cutArgumentsError,
  readToolArguments,
} from "./assistant-closing";
import {
  readAnthropicContent,
  readOpenAiAssistantMessage,
  type OpenAiAssistantMessage,
  type ReplyDeltaSink,
} from "./model-stream";
import { LocalCommandRunner, type LocalCommandOutcome } from "./local-commands-runner";
import { workspacePathOf, type ThinnyOrchestrator } from "./orchestrator";
import { normalizeGoalObjective, normalizeGoalVerifyCommand } from "./harness";
import type { OutlookMessage } from "./outlook-connector";
import { normalizeScheduleTiming, type ScheduleInput } from "./schedule";
import {
  SKILL_CHOICE_MAX_TOKENS,
  SKILL_CHOICE_PROMPT,
  SKILL_CHOICE_TIMEOUT_MS,
  parseSkillChoice,
  skillChoiceRequest,
} from "./skill-choice";
import type { SkillCandidate } from "./skill-base";
import {
  parseSpecialistDesign,
  SPECIALIST_DESIGN_MAX_TOKENS,
  SPECIALIST_DESIGN_PROMPT,
  specialistDesignRequest,
  type SpecialistDesign,
} from "./specialist-design";
import { ToolLoopGuard } from "./tool-loop-guard";
import { DECIDER_MODEL_PROMPT, type DeciderKind } from "./decider";
import { permissionProblemOf } from "./readiness";
import { SpokenReplies } from "./voice-echo";
import { LiveShortcutTracker } from "./voice-shortcuts-live";
import { VOICE_REQUEST_ID_PATTERN } from "./voice-clocks";

export interface AssistantInput {
  text: string;
  language?: LanguageCode;
  source: "voice" | "text";
  autonomous?: boolean;
  /** True when the reply is read on a channel outside the window: nothing of it is said aloud. */
  quiet?: boolean;
  /** What the shell knows of the request (D3): the id, the times and how it began. Every field
   * is optional on the wire; without a requestId nothing is opened, tracked nor stamped. */
  voice?: VoiceRequestMeta;
}

/** How long a tracker of the live shortcuts lives after its last partial (D2). */
const LIVE_TRACKER_TTL_MS = 30_000;

/** One tracker by request while it is spoken: its timer for the next due date, and what the
 * live runs already did, kept for the exchange written at the commit. */
interface LiveTrackerEntry {
  tracker: LiveShortcutTracker;
  timer: ReturnType<typeof setTimeout> | null;
  lastPartialAt: number;
  language: ResolvedLanguage;
  outcome: LocalCommandOutcome | null;
  shortcutKind: string | null;
}

/** The voice request a turn carries, for the clocks of D4. Null outside a voice request with an id. */
interface VoiceRunState {
  requestId: string;
  speechEndedAt?: number;
  committedAt?: number;
  orderChars: number;
  isTurn: boolean;
  ok: boolean;
  model: string | null;
}

export interface AssistantReply {
  speakId: string;
  message: AssistantMessage;
  replyText: string;
  speechText: string;
  language: ResolvedLanguage;
  actions: AssistantActionResult[];
  missionId: string | null;
}

export interface AssistantSupervisorOptions {
  /**
   * When true the assistant recalls the conversation and what it learned about the user. Off
   * unless the daemon turns it on, like the scheduler and the base of skills: a supervisor built
   * bare makes no call behind a reply.
   */
  memory?: boolean;
  /** The clock the assistant reads the current time from, so its answers agree with the scheduler. */
  now?: () => number;
  /** How long a choice of skills waits for the model before the words of the order decide alone. */
  skillChoiceTimeoutMs?: number;
  /**
   * The keys of the BYOK providers. The daemon entry gives the Keychain of the machine; a
   * supervisor built without one keeps the keys given to it in memory only.
   */
  byokKeys?: ByokKeyStore;
}

/** Where the assistant talks to its model, when one is configured. */
interface ChatRoute {
  style: "anthropic" | "openai";
  key: string;
  model: string;
  providerId: keyof typeof LLM_PROVIDERS;
}

/** Messages of the thread read to build the history of a request. */
const HISTORY_LOOKBACK = 40;

/**
 * An action the assistant proposed and that waits for the agreement of the user: a task to
 * create or to delete, a mission to start. It lives in memory, for two minutes, and runs once.
 */
type ProposedAction =
  | { kind: "install"; input: MarketplaceInstallInput; what: string; title: string }
  | { kind: "create"; input: ScheduleInput; timing: ScheduleTiming; what: string; title: string }
  | { kind: "delete"; scheduleId: string; what: string; title: string }
  | { kind: "mission"; goal: string; language: ResolvedLanguage; what: string; title: string }
  | {
      kind: "tool";
      toolName: string;
      args: Record<string, unknown>;
      ruleText: string;
      what: string;
      title: string;
      /** What the catalog of OpenConnector said the action does when it was proposed, for its replay. */
      openConnectorOperation?: OpenConnectorOperation;
    };

type PendingAction = ProposedAction & {
  id: string;
  /** The clock of the assistant when the action was proposed. */
  proposedAt: number;
  /** The last message of the user when it was proposed: a yes counts only if it came after. */
  afterMessageId: string | null;
};

/** What a proposal tells the model: it asks, and the user alone agrees. */
const PROPOSAL_NOTE =
  "Nothing has changed yet. Tell the user what this would do and when, then ask if they want it. " +
  "Call confirm_action with this id and accepted true only in a later turn, after the user agreed.";

/** The reply of a turn, before it is kept in the thread. */
interface ReplyDraft {
  language: ResolvedLanguage;
  source: "voice" | "text" | "autonomous";
  replyText: string;
  speechText: string;
  actions: AssistantActionResult[];
  missionId: string | null;
  quiet?: boolean;
}

// The agents a scheduled task may run: those that run unattended. Codex is read alone, no order starts in it.
const SCHEDULE_AGENTS: readonly AgentType[] = ["thinny", "claude", "zcode", "hermes", "acp"];
const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The answer of a tool that did nothing, with the reason for the model. */
function refused(toolName: string, error: string) {
  return { ok: false, result: { error }, action: { tool: toolName, ok: false, summary: error } };
}

/** D13: what the prompt of a "montre moi" turn says: guide, and do not act. */
export const GUIDE_TURN_PROMPT =
  "Guide the owner: show where the thing is with computer_guide. " +
  "Do not act: clicks, typing and keys are refused for this turn.";

/** D13: the Computer Use tools a guide turn refuses: everything that acts on the Mac. */
const GUIDE_TURN_REFUSED_TOOLS = new Set<string>([
  "computer_open_url",
  "computer_open_app",
  "computer_click",
  "computer_click_element",
  "computer_type",
  "computer_key",
  "computer_scroll",
  "computer_batch",
  "computer_run_command",
]);

/** The budget of tokens of one question of the decider (D15): the answer is one JSON object. */
const DECIDER_MAX_TOKENS = 80;

/** The order that asks for a day to be prepared, alone in the message ("prépare", "prepare my day"). */
const PREPARE_REQUEST =
  /^(?:prepar\w*|pr[ée]par\w*)(?:\s+(?:ma\s+journ[ée]e|la\s+journ[ée]e|my\s+day|moi|mes\s+r[ée]ponses|my\s+replies))?[!.]?$/i;

/** The agent the model named, else the one of the settings: a name that runs no task is never kept. */
function scheduleAgentType(value: unknown, fallback: AgentType): AgentType {
  return SCHEDULE_AGENTS.includes(value as AgentType) ? (value as AgentType) : fallback;
}

/** A timing in a few words for the thread, as "daily at 07:26" or "every 2 h". */
function describeScheduleTiming(timing: ScheduleTiming): string {
  const DAY_MINUTES = 24 * 60;
  switch (timing.kind) {
    case "once": {
      const at = new Date(timing.at);
      const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
      const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
      return `once on ${day} at ${time}`;
    }
    case "every": {
      const minutes = timing.everyMinutes;
      if (minutes % DAY_MINUTES === 0) return `every ${minutes / DAY_MINUTES} d`;
      if (minutes % 60 === 0) return `every ${minutes / 60} h`;
      return `every ${minutes} min`;
    }
    case "daily":
      return `daily at ${timing.time}`;
    case "weekly":
      return `weekly on ${timing.weekdays.map((day) => WEEKDAY_SHORT[day - 1]).join(", ")} at ${timing.time}`;
  }
}

/**
 * What to do about a model that did not answer, from the reason it gave. A key refused, a limit
 * of requests and a provider down do not call for the same gesture.
 */
function modelFailureAdvice(llmError: string, language: ResolvedLanguage): string {
  const status = llmError.match(/\b(\d{3})\b/)?.[1];
  const code = status ? Number(status) : 0;
  if (code === 429) {
    return language === "en"
      ? "The provider limits the requests for now: try again in a moment."
      : "Le fournisseur limite les requêtes pour le moment : réessaie dans un instant.";
  }
  if (code >= 500) {
    return language === "en"
      ? "The provider does not answer for now: try again in a moment."
      : "Le fournisseur ne répond pas pour le moment : réessaie dans un instant.";
  }
  if (code === 401 || code === 403) {
    return language === "en" ? "Check the API key in the settings." : "Vérifie ta clé API dans les réglages.";
  }
  return language === "en"
    ? "Check your connection and the API key in the settings."
    : "Vérifie ta connexion et ta clé API dans les réglages.";
}

interface PlannedStep {
  title: string;
  agentType: AgentType;
  projectPath: string;
  prompt: string;
}

const FR_SIGNALS = [
  /\b(lance|lancer|démarre|demarre|crée|cree|continue|reprends|reprendre|archive|archiver|ferme|fermer|rouvre|valide|approuve|accepte|refuse|rejette|statut|projet|projets|sessions?|tâche|tache|mission|autonome|bonjour|salut|merci|montre|liste|qu'est-ce|tourne|en cours|pour|sur|avec|les|des|une|dans)\b/i,
  /[éèêëàâäîïôöùûüçœ]/i,
];

const EN_SIGNALS = [
  /\b(start|launch|run|create|continue|resume|archive|close|reopen|approve|allow|deny|reject|status|project|projects|what|running|list|show|tell|autonomous|mission|please|hello|thanks|for|on|with|the|and|to)\b/i,
];

export function detectLanguage(text: string, preferred?: LanguageCode): ResolvedLanguage {
  if (preferred === "fr" || preferred === "en") {
    return preferred;
  }

  let frScore = 0;
  let enScore = 0;

  for (const rx of FR_SIGNALS) {
    const matches = text.match(new RegExp(rx.source, "gi"));
    if (matches) frScore += matches.length;
  }
  for (const rx of EN_SIGNALS) {
    const matches = text.match(new RegExp(rx.source, "gi"));
    if (matches) enScore += matches.length;
  }

  if (enScore > frScore) return "en";
  return "fr";
}

// "Comment tu t'appelles ?", "Quel est ton nom ?", "What's your name ?": the whole question, so an
// order such as "quel est le nom du projet" is left to the other routes.
const NAME_QUESTION =
  /^\s*(?:comment\s+(?:tu\s+|vous\s+)?t[’']appelles?(?:[- ](?:tu|vous))?|tu\s+t[’']appelles\s+comment|vous\s+t[’']appelez\s+comment|quel(?:le)?\s+est\s+(?:ton|votre)\s+nom|c[’']est\s+quoi\s+(?:ton|votre)\s+nom|qui\s+es[- ]tu\b|qui\s+[êe]tes[- ]vous\b|what(?:'s|\s+is)\s+your\s+name|who\s+are\s+you\b|tell\s+me\s+your\s+name)\s*[?.!]*\s*$/i;

/** The reply to a question about the assistant's name, or null for any other text. */
export function answerNameQuestion(text: string, language: ResolvedLanguage, name: string): string | null {
  if (!NAME_QUESTION.test(text)) return null;
  return language === "en" ? `I am ${name}, the ThinnyTT assistant.` : `Je m'appelle ${name}, l'assistant de ThinnyTT.`;
}

// An address written as is. Only its name is said: the voice spells the rest out letter by letter.
const BARE_ADDRESS = /https?:\/\/(?:www\.)?([^\s/?#]+)[^\s]*/g;
// An emoji with everything that completes it (skin tone, joiner, keycap, selector) and the
// flags. A digit, # or * counts only as the base of a keycap, so a number is never touched.
const EMOJI = /[0-9#*]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\u20E3\uFE0F]+/gu;

/**
 * The reply as it is read aloud: the whole reply, without what is for the eye only. Markdown
 * marks, code, the address of a link, an emoji (the voice of macOS reads each one as its long
 * name: 2.6 s for a smiley) are left out. Nothing is cut: until 2026-12-16 the text was stopped
 * at 220 characters, and a story was never read to its end.
 */
export function toSpeechText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    // A picture and a link keep their label, never their address.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#+\s*/gm, "")
    .replace(/^[-*]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^[-*]\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(BARE_ADDRESS, (address, name: string) => name + (address.match(/[.,;:!?)\]]+$/)?.[0] ?? ""))
    .replace(EMOJI, (emoji) =>
      // The signs ©, ® and ™ are pictographs too: the voice reads them as words, they stay.
      /^[\u00A9\u00AE\u2122\uFE0F]+$/u.test(emoji) ? emoji.replace(/\uFE0F/gu, "") : "",
    )
    .replace(/\s+/g, " ")
    .replace(/ ([,.)\]])/g, "$1")
    .trim();
}

function extractAgentFromText(text: string): AgentType | null {
  const lower = text.toLowerCase();
  if (/\bclaude(\s+code)?\b/.test(lower)) return "claude";
  if (/\bzcode\b/.test(lower)) return "zcode";
  if (/\bhermes\b/.test(lower)) return "hermes";
  if (/\bacp\b/.test(lower)) return "acp";
  return null;
}

function describeWmoCode(code: number, language: ResolvedLanguage): string {
  const fr: Record<number, string> = {
    0: "ciel degage",
    1: "plutot degage",
    2: "partiellement nuageux",
    3: "couvert",
    45: "brouillard",
    48: "brouillard givrant",
    51: "bruine legere",
    53: "bruine moderee",
    55: "bruine dense",
    61: "pluie faible",
    63: "pluie moderee",
    65: "forte pluie",
    71: "neige faible",
    73: "neige moderee",
    75: "forte neige",
    80: "averses faibles",
    81: "averses moderees",
    82: "fortes averses",
    95: "orage",
  };
  const en: Record<number, string> = {
    0: "clear sky",
    1: "mainly clear",
    2: "partly cloudy",
    3: "overcast",
    45: "fog",
    48: "freezing fog",
    51: "light drizzle",
    53: "moderate drizzle",
    55: "dense drizzle",
    61: "slight rain",
    63: "moderate rain",
    65: "heavy rain",
    71: "slight snow",
    73: "moderate snow",
    75: "heavy snow",
    80: "light rain showers",
    81: "moderate rain showers",
    82: "heavy rain showers",
    95: "thunderstorm",
  };
  const map = language === "en" ? en : fr;
  return map[code] ?? (language === "en" ? "variable conditions" : "temps variable");
}

async function fetchLiveWeather(
  city: string,
  language: ResolvedLanguage,
): Promise<{ ok: true; replyText: string; speechText: string; summary: string } | { ok: false; error: string }> {
  const cleanCity = city.replace(/[?!.,;:'"]/g, "").trim().slice(0, 80);
  if (!cleanCity) {
    return { ok: false, error: "City name required" };
  }
  const geoParams = new URLSearchParams({
    name: cleanCity,
    count: "1",
    language,
    format: "json",
  });
  const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${geoParams.toString()}`, {
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!geoRes.ok) {
    return { ok: false, error: `Geocoding HTTP ${geoRes.status}` };
  }
  const geoJson = (await geoRes.json()) as {
    results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
  };
  const loc = geoJson.results?.[0];
  if (!loc) {
    return {
      ok: false,
      error: language === "en" ? `City "${cleanCity}" not found` : `Ville "${cleanCity}" introuvable`,
    };
  }

  const weatherParams = new URLSearchParams({
    latitude: String(loc.latitude),
    longitude: String(loc.longitude),
    current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m",
    daily: "temperature_2m_max,temperature_2m_min",
    timezone: "auto",
    forecast_days: "1",
  });
  const weatherRes = await fetch(`https://api.open-meteo.com/v1/forecast?${weatherParams.toString()}`, {
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!weatherRes.ok) {
    return { ok: false, error: `Weather HTTP ${weatherRes.status}` };
  }
  const weatherJson = (await weatherRes.json()) as {
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      relative_humidity_2m?: number;
    };
    daily?: {
      temperature_2m_min?: number[];
      temperature_2m_max?: number[];
    };
  };
  const cur = weatherJson.current;
  if (!cur || typeof cur.temperature_2m !== "number") {
    return { ok: false, error: "Weather data unavailable" };
  }

  const temp = Math.round(cur.temperature_2m);
  const feels = typeof cur.apparent_temperature === "number" ? Math.round(cur.apparent_temperature) : temp;
  const wind = typeof cur.wind_speed_10m === "number" ? Math.round(cur.wind_speed_10m) : null;
  const minT = typeof weatherJson.daily?.temperature_2m_min?.[0] === "number"
    ? Math.round(weatherJson.daily.temperature_2m_min[0]!)
    : null;
  const maxT = typeof weatherJson.daily?.temperature_2m_max?.[0] === "number"
    ? Math.round(weatherJson.daily.temperature_2m_max[0]!)
    : null;
  const cond = describeWmoCode(cur.weather_code ?? -1, language);
  const place = loc.country ? `${loc.name} (${loc.country})` : loc.name;

  if (language === "en") {
    const range = minT !== null && maxT !== null ? `, min ${minT} C / max ${maxT} C` : "";
    const windStr = wind !== null ? `, wind ${wind} km/h` : "";
    return {
      ok: true,
      replyText: `Weather in ${place}: ${temp} C (feels like ${feels} C), ${cond}${windStr}${range}.`,
      speechText: `In ${loc.name}, it is currently ${temp} degrees with ${cond}.`,
      summary: `${loc.name}: ${temp} C, ${cond}`,
    };
  }
  const range = minT !== null && maxT !== null ? `, min ${minT} C / max ${maxT} C` : "";
  const windStr = wind !== null ? `, vent ${wind} km/h` : "";
  return {
    ok: true,
    replyText: `Meteo a ${place} : ${temp} C (ressenti ${feels} C), ${cond}${windStr}${range}.`,
    speechText: `A ${loc.name}, il fait actuellement ${temp} degres avec ${cond}.`,
    summary: `${loc.name} : ${temp} C, ${cond}`,
  };
}

export class AssistantSupervisor {
  private readonly orchestrator: ThinnyOrchestrator;
  /** The keys of the BYOK providers, read for each turn: a key saved in the settings is picked up at once. */
  private byokKeys: ByokKeyStore;
  private readonly missionPromises = new Map<string, Promise<AssistantMission>>();
  private readonly missionPlans = new Map<string, PlannedStep[]>();
  private readonly stoppedMissions = new Set<string>();
  /** What the assistant said aloud lately, so its own voice coming back through the microphone is not an order. */
  private readonly spoken = new SpokenReplies();
  /** Counts the tool calls of the message being answered, to stop a model that repeats itself. */
  private readonly loopGuard = new ToolLoopGuard();
  /**
   * Why the last order got no answer from a model: "off" when the command router is chosen on
   * purpose, "no-key" when no key is given, "error" with the reason when the model refused.
   * A reply that falls back on the commands says which one it was.
   */
  private llmOutcome: "ok" | "off" | "no-key" | "error" = "ok";
  private llmError = "";
  private readonly memoryWired: boolean;
  /** The extractions of facts run one after another, after the reply they follow. */
  private memoryChain: Promise<void> = Promise.resolve();
  private memoryPending = 0;
  private memoryStopped = false;
  private readonly now: () => number;
  /** The action that waits for a yes, when there is one. */
  private pending: PendingAction | null = null;
  private readonly skillChoiceTimeoutMs: number;
  /**
   * The tools of the outside services (Linear, Notion, n8n, Composio, the vault, the isolated
   * browser), wired by ConnectorsService. Only a configured service lends its tools to the model.
   */
  public integrations: IntegrationTools | null = null;
  /**
   * Prepares a day for the owner, when they ask for it: the mailbox is sorted and a draft is
   * written under each message that asks for an answer. Wired by ConnectorsService.
   */
  public preparer: ((language: ResolvedLanguage) => Promise<{ replyText: string; speechText: string } | null>) | null =
    null;
  /** Optional read-only Outlook inbox reader wired by ConnectorsService, in addition to Computer Use. */
  public inboxReader:
    | ((options: { limit?: number; unreadOnly?: boolean }) => Promise<
        { ok: true; messages: OutlookMessage[] } | { ok: false; error: string }
      >)
    | null = null;
  /**
   * Tells, when it ends, the work a turn of the conversation launched: a session at work, a
   * command still running. Wired by the daemon; an assistant built bare lets a turn end with the
   * reply, as before 2026-12-19.
   */
  public followUps: AssistantFollowUps | null = null;
  /** What the current turn answers: a follow-up says what came of it. */
  private currentQuestion: { text: string; language: ResolvedLanguage } | null = null;
  /** The runner of the spoken shortcuts, built on the first order; the rules are read again at each run. */
  private voiceShortcutsRunner: LocalCommandRunner | null = null;
  /** The trackers of the live shortcuts (D2): one by request while it is spoken. */
  private readonly liveTrackers = new Map<string, LiveTrackerEntry>();
  /** The voice request this turn carries, for the clocks of D4. Null outside a voice request with an id. */
  private voiceRun: VoiceRunState | null = null;
  /** D13: true while the turn of a "montre moi" runs: the acting tools of Computer Use refuse. */
  private guideTurn = false;
  /** D8: the permission a Computer Use tool of this turn found missing, when one did. */
  private turnPermissionProblem: ReadinessCheckId | null = null;

  /** True while the turn of a "montre moi" runs (D13). */
  public get guideTurnActive(): boolean {
    return this.guideTurn;
  }

  constructor(orchestrator: ThinnyOrchestrator, options: AssistantSupervisorOptions = {}) {
    this.orchestrator = orchestrator;
    this.memoryWired = options.memory === true;
    this.now = options.now ?? (() => Date.now());
    this.skillChoiceTimeoutMs = options.skillChoiceTimeoutMs ?? SKILL_CHOICE_TIMEOUT_MS;
    this.byokKeys = options.byokKeys ?? new MemoryByokKeyStore();
    // The readiness reads the lanes of the assistant through what it already knows (D7):
    // a boolean, never a key nor an account.
    orchestrator.assistantConfiguredProbe = () => this.hasAssistantModel();
  }

  /** Puts a store of keys in place of the one built at start. A test seam, and nothing else uses it. */
  public setByokKeysForTest(store: ByokKeyStore): void {
    this.byokKeys = store;
  }

  /** True when the memory is wired and switched on in the settings. */
  private memoryOn(): boolean {
    return this.memoryWired && this.orchestrator.db.getSettings().assistantMemory;
  }

  /** Ends when no extraction of facts is waiting or running. */
  public memoryIdle(): Promise<void> {
    return this.memoryChain;
  }

  /** Gives up the extractions still waiting, as when the daemon closes. */
  public stopMemory(): void {
    this.memoryStopped = true;
  }

  public listMissions(): AssistantMission[] {
    return this.orchestrator.db.listMissions();
  }

  public waitForMission(missionId: string): Promise<AssistantMission> | null {
    return this.missionPromises.get(missionId) ?? null;
  }

  public async stopMission(missionId: string): Promise<AssistantMission | null> {
    const mission = this.orchestrator.db.getMission(missionId);
    if (!mission) return null;

    this.stoppedMissions.add(missionId);
    this.missionPlans.delete(missionId);
    for (const step of mission.steps) {
      if (step.status === "running" && step.sessionId) {
        await this.orchestrator.cancelSession(step.sessionId);
        step.status = "failed";
        step.lastOutput = "Stopped by user";
      }
    }

    const updated: AssistantMission = {
      ...mission,
      status: "stopped",
      summary:
        mission.language === "en"
          ? "Mission stopped by user."
          : "Mission arretee par l'utilisateur.",
      updatedAt: new Date().toISOString(),
    };
    this.orchestrator.db.upsertMission(updated);
    this.orchestrator.emit({ type: "assistant.mission_updated", payload: updated });
    return updated;
  }

  public resumeMission(
    missionId: string,
    opts?: { skipFailedStep?: boolean; retryPrompt?: string },
  ): AssistantMission | null {
    const existing = this.orchestrator.db.getMission(missionId);
    if (!existing) return null;
    if (existing.status !== "waiting_human") {
      return existing;
    }

    const resumedMission: AssistantMission = {
      ...existing,
      status: "running",
      steps: existing.steps.map((s) => ({ ...s })),
      summary:
        existing.language === "en"
          ? "Resuming mission..."
          : "Reprise de la mission...",
      updatedAt: new Date().toISOString(),
    };

    const cachedPlan = this.missionPlans.get(missionId);
    const planned: PlannedStep[] =
      cachedPlan && cachedPlan.length === resumedMission.steps.length
        ? cachedPlan
        : resumedMission.steps.map((s) => ({
            title: s.title,
            agentType: s.agentType,
            projectPath: s.projectPath,
            prompt: s.title,
          }));
    this.missionPlans.set(missionId, planned);

    let failedIndex = resumedMission.steps.findIndex((s) => s.status === "failed");
    if (failedIndex === -1) {
      failedIndex = resumedMission.steps.findIndex((s) => s.status === "pending");
    }

    let startIndex = resumedMission.steps.length;
    if (failedIndex >= 0) {
      const targetStep = resumedMission.steps[failedIndex]!;
      if (targetStep.sessionId) {
        // Back at rest only: the loop below sends this step its own order.
        this.orchestrator.resetFailedSession(targetStep.sessionId);
      }
      if (opts?.skipFailedStep) {
        targetStep.status = "completed";
        targetStep.lastOutput =
          resumedMission.language === "en"
            ? "Skipped by user"
            : "Etape ignoree par l'utilisateur";
        startIndex = failedIndex + 1;
      } else {
        targetStep.status = "pending";
        startIndex = failedIndex;
      }
    }

    this.stoppedMissions.delete(missionId);
    this.orchestrator.db.upsertMission(resumedMission);
    this.orchestrator.emit({ type: "assistant.mission_updated", payload: resumedMission });

    const completionPromise = (async () => {
      await Promise.resolve();
      return this.executeMissionLoop(
        resumedMission,
        planned,
        startIndex,
        opts?.skipFailedStep ? undefined : opts?.retryPrompt,
      );
    })();
    this.missionPromises.set(resumedMission.id, completionPromise);
    void completionPromise.finally(() => {
      if (this.missionPromises.get(resumedMission.id) === completionPromise) {
        this.missionPromises.delete(resumedMission.id);
      }
      this.stoppedMissions.delete(resumedMission.id);
    });

    return {
      ...resumedMission,
      steps: resumedMission.steps.map((s) => ({ ...s })),
    };
  }

  public async handleMessage(input: AssistantInput): Promise<AssistantReply> {
    const settings = this.orchestrator.db.getSettings();
    // D13: a "montre moi" runs its turn in guide, even in live: the assistant is told to guide and the
    // acting tools of Computer Use are refused for that turn alone. The flag lives for the
    // request, whatever path it takes.
    this.guideTurn = isGuideOrder(input.text);
    // Each message counts its tool calls from zero.
    this.loopGuard.reset();
    try {
      return await this.handleMessageInner(input, settings);
    } finally {
      this.guideTurn = false;
    }
  }

  private async handleMessageInner(input: AssistantInput, settings: ThinnySettings): Promise<AssistantReply> {
    // D7: before a voice request the readiness asks the helper again, bounded to 300 ms; a
    // failure of the refresh never fails the request.
    if (input.source === "voice") {
      await this.orchestrator.refreshReadinessSoon();
    }
    const preferredLang =
      input.language && input.language !== "auto"
        ? input.language
        : settings.language !== "auto"
          ? settings.language
          : "auto";
    let language = detectLanguage(input.text, preferredLang);

    // The clocks of the voice (D3, D4): a request with an id opens its file at the entry and the
    // text of the order stamps the transcript. Without an id the request is served as before.
    const voiceMeta = input.source === "voice" ? input.voice : undefined;
    const voiceRequestId = voiceMeta && VOICE_REQUEST_ID_PATTERN.test(voiceMeta.requestId) ? voiceMeta.requestId : null;
    if (voiceRequestId && voiceMeta) {
      this.orchestrator.voiceClocks.open(voiceRequestId, {
        startedAt: this.now(),
        startedBy: voiceMeta.startedBy,
        stt: voiceMeta.stt,
        wakeWord: voiceMeta.wakeWord,
      });
      this.orchestrator.voiceClocks.stamp(voiceRequestId, "transcript", voiceMeta.committedAt ?? this.now());
      this.voiceRun = {
        requestId: voiceRequestId,
        speechEndedAt: voiceMeta.speechEndedAt,
        committedAt: voiceMeta.committedAt,
        orderChars: input.text.length,
        isTurn: false,
        ok: false,
        model: null,
      };
      // D4, D11: the request committed and may now be acting through Computer Use; its id stays
      // until the run ends, so the clocks `pointer` and `action` land in its file.
      this.orchestrator.setActiveVoiceRequestId(voiceRequestId);
    }

    try {
      // After a reply the microphone stays open for a follow-up, and the speakers send the reply back.
      if (input.source === "voice" && this.spoken.echoes(input.text)) {
        const echo = this.ignoreEcho(input.text, language);
        this.voiceRunEnd("turn");
        return echo;
      }
      // A short spoken order that is a known shortcut runs on the Mac with no model call (D2, D3).
      // Null (a stop with no run in progress, an encore too late) goes on to the model as before.
      // A request whose partials were tracked (D2) decides at the commit with its tracker: the
      // phrases that already ran while the owner spoke are dropped (the first run wins), the
      // remainder alone goes on to the model.
      if (input.source === "voice" && settings.voiceLocalCommands !== false) {
        const entry = voiceRequestId ? this.liveTrackers.get(voiceRequestId) : undefined;
        if (entry) {
          this.liveTrackers.delete(voiceRequestId!);
          if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = null;
          }
          const final = entry.tracker.onFinal(input.text, this.now());
          if (final.run) {
            const outcome = await this.runVoiceShortcut(final.run, language, input.text, Boolean(input.quiet));
            if (outcome) {
              this.voiceRunEnd("shortcut", final.run.kind);
              return outcome;
            }
            // The run could not happen (a context absent): the order goes on as if nothing ran.
          } else if (final.remainder === "") {
            if (entry.outcome) {
              const outcome = entry.outcome;
              entry.outcome = null;
              const reply = this.keepShortcutExchange(input.text, language, outcome, Boolean(input.quiet));
              this.voiceRunEnd("shortcut", entry.shortcutKind ?? undefined);
              return reply;
            }
            // A live attempt that produced nothing: the whole order goes on to the model.
          } else {
            input = { ...input, text: final.remainder };
            language = detectLanguage(input.text, preferredLang);
          }
        } else {
          const shortcut = matchLocalCommand(input.text);
          if (shortcut) {
            const outcome = await this.runVoiceShortcut(shortcut, language, input.text, Boolean(input.quiet));
            if (outcome) {
              this.voiceRunEnd("shortcut", shortcut.kind);
              return outcome;
            }
          }
        }
      }
      // D16: an order that began without the wake word and without the key is judged first: not
      // for him, the request ends here without a turn and no model is called, and its summary of
      // clocks counts it as ignored. Only a shell that sends the meta of the request is judged:
      // an older shell sends no `voice` field at all and is still served by a turn, whatever it
      // says (the round keeps the wire compatible in both directions).
      if (
        input.source === "voice" &&
        input.voice !== undefined &&
        input.voice.wakeWord !== true &&
        input.voice.startedBy !== "hotkey_tap" &&
        input.voice.startedBy !== "hotkey_hold"
      ) {
        const forMe = await this.orchestrator.decider.ask({ kind: "for_me", text: input.text, wakeWord: false, hotkey: false });
        if (forMe.answer === false) {
          const text = language === "en" ? "I don't think that was for me." : "Je ne crois pas que c'etait pour moi.";
          const reply = this.finalizeReply({
            language,
            source: input.source,
            replyText: text,
            speechText: text,
            actions: [],
            missionId: null,
            quiet: input.quiet,
          });
          if (this.voiceRun) {
            this.orchestrator.voiceClocks.stamp(this.voiceRun.requestId, "done", this.now());
            this.voiceRunEnd("turn", undefined, true);
          }
          return reply;
        }
      }

      // From here the request always ends with a turn: the clocks say so.
      if (this.voiceRun) this.voiceRun.isTurn = true;
      return await this.runTurn(input, language, settings);
    } finally {
      // The turn is over: the clock `done` is stamped and the summary written (D4). The exits
      // before the turn (an echo, a shortcut alone) ended their run themselves.
      if (this.voiceRun) {
        this.orchestrator.voiceClocks.stamp(this.voiceRun.requestId, "done", this.now());
        this.voiceRunEnd("turn");
      }
    }
  }

  /**
   * The turn itself: the history read, the message of the user stored, then the paths that
   * answer it (a pending agreement, a slash command, the question of the name, a mission, the
   * model, the deterministic router). The Slime comes back from thinking at the end.
   */
  private async runTurn(input: AssistantInput, language: ResolvedLanguage, settings: ThinnySettings): Promise<AssistantReply> {
    // What the tools of this turn answer. A bare yes or no confirms what was asked just before:
    // the question stays the one of that request.
    if (!isBareAgreement(input.text)) this.currentQuestion = { text: input.text, language };
    // D8: the permission this turn found missing, read again for every order.
    this.turnPermissionProblem = null;

    // Read before the message is stored, so the history holds what came before it. What nothing
    // said again for ninety days goes first: it is neither recalled nor sent to the model.
    const remember = this.memoryOn();
    if (remember) this.orchestrator.db.forgetStaleFacts(new Date(this.now()));
    const history = remember
      ? buildConversationHistory(this.orchestrator.db.listAssistantMessages(HISTORY_LOOKBACK), null)
      : [];
    const userMsg = this.orchestrator.db.addAssistantMessage({
      role: "user",
      source: input.source,
      language,
      text: input.text,
      speechText: null,
      actions: [],
      missionId: null,
    });
    this.orchestrator.emit({ type: "assistant.message", payload: userMsg });

    this.orchestrator.setVoiceState(
      "thinking",
      language === "en" ? `${settings.assistantName} thinking...` : `${settings.assistantName} reflechit...`,
    );

    const finish = (draft: ReplyDraft) => this.finalizeReply({ ...draft, quiet: input.quiet });
    try {
      // A bare "yes" or "no" answers what was proposed: settled on the spot, without the model.
      const pending = this.livePending();
      if (pending && isBareAgreement(input.text)) {
        return finish(
          await this.settlePending(pending, agreementAtStart(input.text) === "yes", language, input.source),
        );
      }
      // A no that says something else ("no, at 9 instead") drops the proposal; the sentence goes on.
      if (pending && agreementAtStart(input.text) === "no") {
        this.pending = null;
        this.emitPendingProposal();
      }

      // Chat slash commands (/tasks, /status, /usage, /memory, /rules, /stop, /clear, /help)
      if (input.text.trim().toLowerCase() === "/clear") {
        const removed = this.orchestrator.db.clearAssistantMessages();
        const text =
          language !== "en"
            ? `Conversation effacée (${removed} message(s)).`
            : `Conversation cleared (${removed} message(s)).`;
        const nowIso = new Date().toISOString();
        const ephemeralId = `assistant-clear-${Date.now()}`;
        return {
          speakId: ephemeralId,
          replyText: text,
          speechText: text,
          language,
          actions: [],
          missionId: null,
          message: {
            id: ephemeralId,
            role: "assistant",
            text,
            speechText: text,
            language,
            source: input.source,
            actions: [],
            missionId: null,
            createdAt: nowIso,
          },
        };
      }
      const slashReply = await this.handleSlashCommand(input.text, language, input.source);
      if (slashReply) {
        return finish(slashReply);
      }

      // Who are you: answered from the setting, whatever the provider, before any model is called.
      const nameAnswer = answerNameQuestion(input.text, language, settings.assistantName);
      if (nameAnswer) {
        return finish({
          language,
          source: input.source,
          replyText: nameAnswer,
          speechText: nameAnswer,
          actions: [],
          missionId: null,
        });
      }

      const isExplicitMission =
        input.autonomous === true ||
        /^(mission\s+autonome|objectif\s+autonome|autonomous\s+mission|run\s+mission)\s*[:\-]/i.test(
          input.text.trim(),
        );

      if (isExplicitMission) {
        const goal = input.text
          .trim()
          .replace(
            /^(mission\s+autonome|objectif\s+autonome|autonomous\s+mission|run\s+mission)\s*[:\-]\s*/i,
            "",
          )
          .trim();
        const { mission } = this.startAutonomousMission(goal || input.text.trim(), language);
        return finish(this.missionStarted(mission, language, input.source));
      }

      // Use cloud LLM tool-calling if enabled and API key is available. The reply streams only
      // when the voice would read it: elsewhere the pieces have nowhere to go.
      const streamReply = settings.ttsEnabled && settings.autoSpeakReplies && !input.quiet;
      const llmReply = await this.tryCloudLlm(input.text, language, history, remember, streamReply);
      if (llmReply) {
        if (this.voiceRun) this.voiceRun.model = settings.assistantProvider;
        // An agent run as the supervisor through its CLI is not an API to ask again.
        if (remember && settings.assistantProvider !== "local-cli") {
          this.rememberExchange(input.text, llmReply.replyText, {
            messageId: userMsg.id,
            excerpt: input.text,
          });
        }
        return finish(
          this.withPermissionProblem({
            language,
            source: input.source,
            replyText: llmReply.replyText,
            speechText: llmReply.speechText,
            actions: llmReply.actions,
            missionId: null,
          }),
        );
      }

      // Deterministic FR/EN command router (zero API keys required)
      const routed = await this.routeDeterministic(input.text, language);
      return finish(
        this.withPermissionProblem({
          language,
          source: input.source,
          replyText: routed.replyText,
          speechText: routed.speechText,
          actions: routed.actions,
          missionId: routed.missionId ?? null,
        }),
      );
    } finally {
      this.orchestrator.setVoiceState("idle");
    }
  }

  /**
   * D8: the reply of a turn that met a missing permission gains the sentence that says what and
   * where, and the action that draws the button of the page of System Settings.
   */
  private withPermissionProblem(draft: ReplyDraft): ReplyDraft {
    const problem = this.turnPermissionProblem;
    if (!problem) return draft;
    const lang: "fr" | "en" = draft.language === "en" ? "en" : "fr";
    const sentence = readinessSentence(problem, lang);
    const action: AssistantActionResult = {
      tool: "open_settings",
      ok: true,
      summary: lang === "en" ? "Open Settings" : "Ouvrir Réglages",
      target: problem,
    };
    return {
      ...draft,
      replyText: `${draft.replyText}\n${sentence}`.trim(),
      speechText: `${draft.speechText} ${sentence}`.trim(),
      actions: [...draft.actions, action],
    };
  }

  /** The runner of the spoken shortcuts, built on the first order. */
  private voiceShortcuts(): LocalCommandRunner {
    if (!this.voiceShortcutsRunner) {
      this.voiceShortcutsRunner = new LocalCommandRunner({
        computerUse: this.orchestrator.computerUse,
        policy: (toolName, args) => {
          // The same evaluation as executeTool, on the server, read again at each order: the
          // rules of the owner change.
          const rules = this.orchestrator.db.listRules();
          const settings = this.orchestrator.db.getSettings();
          return evaluateOwnerPolicy({ toolName, args, rules, standingInstruction: settings.standingInstruction });
        },
        // D12: clear_ink and the mode shortcuts erase the marks through the same event.
        onInk: (event) => this.orchestrator.emit({ type: "computer_use.ink", payload: event }),
        // D10, D20: a mode is the word of the owner, read at each order and patched by the
        // shortcuts mode_guide, mode_dry_run and mode_live.
        mode: () => this.orchestrator.db.getSettings().computerUseMode ?? "live",
        setComputerUseMode: (mode) => this.orchestrator.db.updateSettings({ computerUseMode: mode }),
      });
    }
    return this.voiceShortcutsRunner;
  }

  /**
   * The shortcut of a request while it is spoken (D2): the partial matched a phrase and its grace
   * ran out. The same path as the commit decides: the settings, the owner rules, the mode of
   * Computer Use. The live run opens no turn and writes no message of the user: what it did is
   * kept in the tracker, and the exchange is written when the request commits. The daemon tells
   * the clients with `voice.shortcut`, and the clocks of D4 stamp `action`.
   */
  private async considerVoicePartialRun(requestId: string, match: LocalCommandMatch, entry: LiveTrackerEntry): Promise<void> {
    let outcome: LocalCommandOutcome | null = null;
    try {
      outcome = await this.runShortcutAction(match, entry.language);
    } catch {
      // A shortcut that throws while the owner still speaks loses nothing: at the commit the
      // final order goes on as if the live run had not happened.
      outcome = null;
    }
    if (this.liveTrackers.get(requestId) !== entry) return;
    if (!outcome) return;
    if (this.orchestrator.getVoiceState() === "thinking") {
      this.orchestrator.setVoiceState("idle");
    }
    entry.outcome = outcome;
    entry.shortcutKind = match.kind;
    this.orchestrator.emit({
      type: "voice.shortcut",
      payload: { requestId, kind: match.kind, ok: outcome.ok, at: this.now() },
    });
    // The clocks of the live run (D4): the file opens at the first run, the action is stamped now.
    this.orchestrator.voiceClocks.open(requestId, { startedAt: this.now() });
    this.orchestrator.voiceClocks.stamp(requestId, "action", this.now());
  }

  /**
   * Runs what a partial matched, at its grace or at once. The timers live here, one by tracker:
   * the tracker itself waits for nothing.
   */
  public async considerVoicePartial(msg: { requestId: string; text: string; seq: number; at: number }): Promise<void> {
    void msg.seq;
    if (!VOICE_REQUEST_ID_PATTERN.test(msg.requestId)) return;
    if (msg.text.trim() === "") return;
    const settings = this.orchestrator.db.getSettings();
    if (settings.voiceLocalCommands === false) return;
    const now = Date.now();
    this.sweepLiveTrackers(now);
    let entry = this.liveTrackers.get(msg.requestId);
    if (!entry) {
      entry = {
        tracker: new LiveShortcutTracker(),
        timer: null,
        lastPartialAt: now,
        language: detectLanguage(msg.text, "auto"),
        outcome: null,
        shortcutKind: null,
      };
      this.liveTrackers.set(msg.requestId, entry);
    }
    entry.lastPartialAt = now;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    const decision = entry.tracker.onPartial(msg.text, now);
    if (decision.run) {
      await this.considerVoicePartialRun(msg.requestId, decision.run, entry);
      return;
    }
    if (decision.dueAt !== undefined) {
      const delay = Math.max(0, decision.dueAt - Date.now());
      const timer = setTimeout(() => {
        const current = this.liveTrackers.get(msg.requestId);
        if (current) current.timer = null;
        void this.fireLiveDue(msg.requestId);
      }, delay);
      timer.unref?.();
      entry.timer = timer;
    }
  }

  /** The due date of a tracker came and no partial replaced it: the phrase runs. */
  private async fireLiveDue(requestId: string): Promise<void> {
    const entry = this.liveTrackers.get(requestId);
    if (!entry) return;
    const decision = entry.tracker.onTick(Date.now());
    if (!decision.run) return;
    await this.considerVoicePartialRun(requestId, decision.run, entry);
  }

  /** Drops the trackers that heard nothing for thirty seconds: the request is over or lost. */
  private sweepLiveTrackers(now: number): void {
    for (const [id, entry] of this.liveTrackers) {
      if (now - entry.lastPartialAt <= LIVE_TRACKER_TTL_MS) continue;
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      this.liveTrackers.delete(id);
    }
  }

  /**
   * Runs the action of a spoken shortcut: the Slime shows the thinking during the whole action,
   * the rules of the owner are evaluated on the server. Null when the order depends on a context
   * that is absent (a stop with no run in progress, an encore too late). On success the state
   * stays on thinking: the caller ends it, after the exchange is written.
   */
  private async runShortcutAction(shortcut: LocalCommandMatch, language: ResolvedLanguage): Promise<LocalCommandOutcome | null> {
    const settings = this.orchestrator.db.getSettings();
    const stateBefore = this.orchestrator.getVoiceState();
    this.orchestrator.setVoiceState(
      "thinking",
      language === "en" ? `${settings.assistantName} thinking...` : `${settings.assistantName} reflechit...`,
    );
    try {
      const outcome = await this.voiceShortcuts().run(shortcut, language);
      if (!outcome) {
        // The order goes on to the model exactly as before: the state goes back where it was.
        this.orchestrator.setVoiceState(stateBefore);
        return null;
      }
      return outcome;
    } catch (error) {
      // Every exit that did not reach the restore above, a throw first of all, puts the state
      // back where it was.
      if (this.orchestrator.getVoiceState() === "thinking") {
        this.orchestrator.setVoiceState(stateBefore);
      }
      throw error;
    }
  }

  /**
   * Keeps the exchange of a shortcut in the thread like any other turn: the order stored as a
   * message of the user, the reply through `finalizeReply`, quiet when it worked (D4: a shortcut
   * that worked says nothing aloud, its effect is on the screen).
   */
  private keepShortcutExchange(orderText: string, language: ResolvedLanguage, outcome: LocalCommandOutcome, quiet: boolean): AssistantReply {
    // The clock `action` of the shortcut path (D4): the helper acknowledged the command. When the
    // action already ran while the owner spoke, the live stamp wins (the first stamp of a clock).
    if (this.voiceRun) {
      this.orchestrator.voiceClocks.stamp(this.voiceRun.requestId, "action", this.now());
    }
    const userMsg = this.orchestrator.db.addAssistantMessage({
      role: "user",
      source: "voice",
      language,
      text: orderText,
      speechText: null,
      actions: [],
      missionId: null,
    });
    this.orchestrator.emit({ type: "assistant.message", payload: userMsg });
    try {
      return this.finalizeReply({
        language,
        source: "voice",
        replyText: outcome.replyText,
        speechText: outcome.speechText,
        actions: [outcome.action],
        missionId: null,
        // Quiet follows the channel (a reply read elsewhere says nothing) as well as the outcome
        // (D4: a shortcut that worked says nothing aloud).
        quiet: quiet || outcome.ok,
      });
    } finally {
      this.orchestrator.setVoiceState("idle");
    }
  }

  /**
   * Runs a spoken shortcut at the commit and keeps the exchange in the thread. Null when the
   * order depends on a context that is absent: the hook above then leaves everything as it was,
   * and the order goes on to the model exactly as before.
   */
  private async runVoiceShortcut(
    shortcut: LocalCommandMatch,
    language: ResolvedLanguage,
    orderText: string,
    quiet: boolean,
  ): Promise<AssistantReply | null> {
    const outcome = await this.runShortcutAction(shortcut, language);
    if (!outcome) return null;
    return this.keepShortcutExchange(orderText, language, outcome, quiet);
  }

  /**
   * Closes the clocks of the voice request: the summary of kind shortcut or turn (D4). Once and
   * only once by request; the exits before the turn call it with their own kind. An order the
   * decider dropped as not for him ends with ignored true (D16).
   */
  private voiceRunEnd(kind: "shortcut" | "turn", shortcutKind?: string, ignored?: boolean): void {
    const run = this.voiceRun;
    if (!run) return;
    this.voiceRun = null;
    // The request is over: Computer Use no longer stamps its clocks (D4, D11).
    this.orchestrator.setActiveVoiceRequestId(null);
    this.orchestrator.voiceClocks.end(run.requestId, {
      speechEndedAt: run.speechEndedAt,
      committedAt: run.committedAt,
      kind,
      shortcutKind,
      orderChars: run.orderChars,
      model: run.model,
      ok: run.ok,
      ...(ignored ? { ignored: true } : {}),
    });
  }

  /**
   * Persist and broadcast an assistant reply.
   *
   * Speech deduplication contract:
   * Every assistant reply generates a fresh `speakId` (independent of `message.id`).
   * The daemon emits at most ONE `assistant.speak` event with this `speakId`, and
   * `POST /api/assistant/message` returns the identical `speakId` in its JSON body.
   * Native shells deduplicate spoken TTS playback on `speakId` across both channels.
   */
  private finalizeReply(params: ReplyDraft): AssistantReply {
    const cleanSpeech = toSpeechText(params.speechText || params.replyText);
    const speakId = crypto.randomUUID();
    const assistantMsg = this.orchestrator.db.addAssistantMessage({
      role: "assistant",
      source: params.source,
      language: params.language,
      text: params.replyText,
      speechText: cleanSpeech,
      actions: params.actions,
      missionId: params.missionId,
    });

    this.orchestrator.emit({ type: "assistant.message", payload: assistantMsg });

    // The first non-empty text of the reply stamps the clock `answer` of the voice request (D4).
    if (this.voiceRun && params.replyText.trim() !== "") {
      this.voiceRun.ok = true;
      this.orchestrator.voiceClocks.stamp(this.voiceRun.requestId, "answer", this.now());
    }

    const settings = this.orchestrator.db.getSettings();
    if (!params.quiet && settings.ttsEnabled && settings.autoSpeakReplies) {
      this.spoken.remember(cleanSpeech);
      const speakPayload: AssistantSpeakPayload = {
        speakId,
        text: params.replyText,
        speechText: cleanSpeech,
        language: params.language,
        messageId: assistantMsg.id,
      };
      this.orchestrator.emit({
        type: "assistant.speak",
        payload: speakPayload,
      });
    }

    return {
      speakId,
      message: assistantMsg,
      replyText: params.replyText,
      speechText: cleanSpeech,
      language: params.language,
      actions: params.actions,
      missionId: params.missionId,
    };
  }

  /**
   * The microphone sent back a sentence the assistant just said. Nothing is launched, and nothing is said
   * aloud: an answer would be heard again in turn. The thread keeps the trace of what was heard.
   */
  private ignoreEcho(heard: string, language: ResolvedLanguage): AssistantReply {
    const actions: AssistantActionResult[] = [{ tool: "ignored_echo", ok: false, summary: heard }];
    const text =
      language === "en"
        ? `I heard my own reply coming back through the microphone, so I did nothing: "${truncateSummary(heard, 120)}".`
        : `J'ai entendu ma propre réponse revenir par le micro, je ne fais rien : « ${truncateSummary(heard, 120)} ».`;
    const message = this.orchestrator.db.addAssistantMessage({
      role: "assistant",
      source: "voice",
      language,
      text,
      speechText: "",
      actions,
      missionId: null,
    });
    this.orchestrator.emit({ type: "assistant.message", payload: message });
    return {
      speakId: crypto.randomUUID(),
      message,
      replyText: text,
      speechText: "",
      language,
      actions,
      missionId: null,
    };
  }

  /** Keeps an action waiting for a yes. A new proposal replaces the one before it. */
  private propose(action: ProposedAction): PendingAction {
    this.pending = {
      ...action,
      id: crypto.randomUUID(),
      proposedAt: this.now(),
      afterMessageId: this.lastUserMessageId(),
    };
    this.emitPendingProposal();
    return this.pending;
  }

  /** The action that waits, unless nobody answered it in time. */
  private livePending(): PendingAction | null {
    if (this.pending && isConfirmationExpired(this.pending.proposedAt, this.now())) {
      this.pending = null;
      this.emitPendingProposal();
    }
    return this.pending;
  }

  public async proposeMarketplaceInstall(request: MarketplaceInstallInput) {
    const input = marketplaceInput(request);
    const reading = await this.orchestrator.marketplace.read(input);
    const targets = input.targets?.length ? `, linked to ${input.targets.join(", ")}` : "";
    const pending = this.propose({
      kind: "install", input: { ...input, ...reading.draft }, title: input.name,
      what: `install ${input.name} from ${reading.origin}${targets}`,
    });
    return { id: pending.id, action: pending.what, scan: reading.scan };
  }

  /** Public view of the currently live proposal for interactive chat cards. */
  public getPendingProposal(): PendingProposal | null {
    const p = this.livePending();
    if (!p) return null;
    if (p.kind === "create") {
      return {
        id: p.id,
        kind: "create",
        title: p.title,
        what: p.what,
        detail: typeof p.input.prompt === "string" ? p.input.prompt : p.what,
        timing: p.timing,
        agentType: p.input.agentType as AgentType | undefined,
        proposedAt: p.proposedAt,
        expiresAt: p.proposedAt + CONFIRMATION_TTL_MS,
      };
    }
    if (p.kind === "delete") {
      return {
        id: p.id,
        kind: "delete",
        title: p.title,
        what: p.what,
        detail: p.what,
        proposedAt: p.proposedAt,
        expiresAt: p.proposedAt + CONFIRMATION_TTL_MS,
      };
    }
    if (p.kind === "install") {
      return {
        id: p.id, kind: "tool", title: p.title, what: p.what, detail: p.what,
        proposedAt: p.proposedAt, expiresAt: p.proposedAt + CONFIRMATION_TTL_MS,
      };
    }
    if (p.kind === "tool") {
      return {
        id: p.id,
        kind: "tool",
        title: p.title,
        what: p.what,
        detail: p.ruleText,
        ruleText: p.ruleText,
        openConnectorCall: openConnectorCallOf(p.toolName, p.args),
        proposedAt: p.proposedAt,
        expiresAt: p.proposedAt + CONFIRMATION_TTL_MS,
      };
    }
    return {
      id: p.id,
      kind: "mission",
      title: p.title,
      what: p.what,
      detail: p.goal,
      proposedAt: p.proposedAt,
      expiresAt: p.proposedAt + CONFIRMATION_TTL_MS,
    };
  }

  private emitPendingProposal(): void {
    this.orchestrator.emit({ type: "assistant.proposal", payload: this.getPendingProposal() });
  }

  /** Settles a live proposal from an interactive button click in the UI. */
  public async settlePendingProposal(
    id: string,
    accepted: boolean,
    preferredLanguage?: LanguageCode,
  ): Promise<AssistantReply | null> {
    const pending = this.livePending();
    if (!pending || pending.id !== id) return null;
    const settings = this.orchestrator.db.getSettings();
    const lang: ResolvedLanguage =
      preferredLanguage === "en" || (preferredLanguage !== "fr" && settings.language === "en")
        ? "en"
        : "fr";
    const draft = await this.settlePending(pending, accepted, lang, "text");
    return this.finalizeReply(draft);
  }

  /** Handles Nod-inspired instant chat slash commands without spending a model call. */
  private async handleSlashCommand(
    rawText: string,
    language: ResolvedLanguage,
    source: "voice" | "text",
  ): Promise<ReplyDraft | null> {
    const trimmed = rawText.trim();
    if (!trimmed.startsWith("/")) return null;
    const cmd = trimmed.split(/\s+/)[0]!.toLowerCase();
    const fr = language !== "en";

    if (cmd === "/clear") {
      const removed = this.orchestrator.db.clearAssistantMessages();
      const text = fr
        ? `Conversation effacée (${removed} message(s)).`
        : `Conversation cleared (${removed} message(s)).`;
      return { language, source, replyText: text, speechText: text, actions: [], missionId: null };
    }

    if (cmd === "/tasks") {
      const sessions = this.orchestrator.listSessions({ activeOnly: true });
      const running = sessions.filter((s) => s.status === "running");
      const waiting = sessions.filter((s) => s.status === "waiting_approval");
      const schedules = this.orchestrator.schedules.list().filter((s) => s.enabled);
      const lines: string[] = [];
      if (running.length > 0) {
        lines.push(fr ? "**En cours :**" : "**Running:**");
        for (const s of running.slice(0, 6)) lines.push(`- ${s.title} (${s.agentType})`);
      }
      if (waiting.length > 0) {
        lines.push(fr ? "**En attente d'accord :**" : "**Waiting for approval:**");
        for (const s of waiting.slice(0, 6)) lines.push(`- ${s.title} (${s.agentType})`);
      }
      if (lines.length === 0) {
        lines.push(fr ? "Aucune tâche en cours." : "No tasks running right now.");
      }
      lines.push(
        fr
          ? `${schedules.length} routine(s) planifiée(s) active(s).`
          : `${schedules.length} active scheduled routine(s).`,
      );
      const replyText = lines.join("\n");
      return {
        language,
        source,
        replyText,
        speechText: toSpeechText(replyText),
        actions: [{ tool: "list_sessions", ok: true, summary: `${running.length} running, ${waiting.length} waiting` }],
        missionId: null,
      };
    }

    if (cmd === "/usage") {
      const exec = await this.executeTool("get_usage_summary", {});
      const report = exec.result as ReturnType<typeof buildUsageReport>;
      const limitStr =
        report.monthlyBudgetUsd !== null
          ? `$${report.monthlyBudgetUsd.toFixed(2)}`
          : fr
            ? "aucune limite"
            : "no limit";
      const replyText = fr
        ? `Dépenses de ${report.month} : $${report.spentUsd.toFixed(2)} (prévision : $${report.projectedMonthUsd.toFixed(2)}, limite : ${limitStr}). ${report.totalTurns} tour(s) enregistré(s).`
        : `Spending for ${report.month}: $${report.spentUsd.toFixed(2)} (projected: $${report.projectedMonthUsd.toFixed(2)}, limit: ${limitStr}). ${report.totalTurns} recorded turn(s).`;
      return {
        language,
        source,
        replyText,
        speechText: toSpeechText(replyText),
        actions: [exec.action],
        missionId: null,
      };
    }

    if (cmd === "/memory") {
      const facts = this.orchestrator.db.listAssistantFacts();
      const skills = this.orchestrator.db.listLearnedSkills();
      const lines = [
        fr
          ? `${facts.length} souvenir(s) actif(s) et ${skills.length} savoir-faire enregistré(s).`
          : `${facts.length} active memory item(s) and ${skills.length} learned skill(s).`,
        ...facts.slice(0, 5).map((f) => `- [${f.area ?? "about"}] ${f.text}`),
      ];
      const replyText = lines.join("\n");
      return { language, source, replyText, speechText: toSpeechText(replyText), actions: [], missionId: null };
    }

    if (cmd === "/rules") {
      const settings = this.orchestrator.db.getSettings();
      const rules = this.orchestrator.db.listRules().filter((r) => r.enabled);
      const lines: string[] = [];
      if (settings.standingInstruction.trim()) {
        lines.push(fr ? `Consignes : ${settings.standingInstruction.trim()}` : `Standing instructions: ${settings.standingInstruction.trim()}`);
      }
      if (rules.length === 0) {
        lines.push(fr ? "Aucune règle de confiance active." : "No active trust rules.");
      } else {
        for (const r of rules) lines.push(`- [${r.category}] ${r.text}`);
      }
      const replyText = lines.join("\n");
      return { language, source, replyText, speechText: toSpeechText(replyText), actions: [], missionId: null };
    }

    if (cmd === "/status") {
      const sessions = this.orchestrator.listSessions({ activeOnly: true });
      const running = sessions.filter((s) => s.status === "running").length;
      const schedules = this.orchestrator.schedules.list().filter((s) => s.enabled).length;
      const spend = this.orchestrator.currentMonthSpendUsd();
      const facts = this.orchestrator.db.listAssistantFacts().length;
      const rules = this.orchestrator.db.listRules().filter((r) => r.enabled).length;
      const replyText = fr
        ? `État : ${sessions.length} session(s) ouverte(s) (${running} en cours), ${schedules} routine(s) active(s), $${spend.toFixed(2)} dépensés ce mois, ${facts} souvenir(s), ${rules} règle(s).`
        : `Status: ${sessions.length} open session(s) (${running} running), ${schedules} active schedule(s), $${spend.toFixed(2)} spent this month, ${facts} memory item(s), ${rules} rule(s).`;
      return {
        language,
        source,
        replyText,
        speechText: toSpeechText(replyText),
        actions: [{ tool: "list_sessions", ok: true, summary: `${sessions.length} open` }],
        missionId: null,
      };
    }

    if (cmd === "/stop") {
      const runningSessions = this.orchestrator.listSessions({ activeOnly: true }).filter((s) => s.status === "running");
      const activeMissions = this.listMissions().filter((m) => m.status === "running" || m.status === "planning");
      for (const m of activeMissions) await this.stopMission(m.id);
      for (const s of runningSessions) await this.orchestrator.cancelSession(s.id);
      const count = runningSessions.length + activeMissions.length;
      const replyText =
        count === 0
          ? fr
            ? "Aucune tâche en cours à arrêter."
            : "No running tasks to stop."
          : fr
            ? `${count} tâche(s) en cours arrêtée(s).`
            : `Stopped ${count} running task(s).`;
      return { language, source, replyText, speechText: replyText, actions: [], missionId: null };
    }

    if (cmd === "/help") {
      const replyText = fr
        ? "Commandes disponibles : /tasks, /status, /usage, /memory, /rules, /stop, /clear, /help."
        : "Available commands: /tasks, /status, /usage, /memory, /rules, /stop, /clear, /help.";
      return { language, source, replyText, speechText: replyText, actions: [], missionId: null };
    }

    return null;
  }

  /** The last message of the user in the thread, when there is one. */
  private lastUserMessageId(): string | null {
    const messages = this.orchestrator.db.listAssistantMessages(HISTORY_LOOKBACK);
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]!;
      if (message.role === "user") return message.id;
    }
    return null;
  }

  /**
   * Whether the user agreed since the proposal: true when the last message of the user that came
   * after it starts with a yes. A later message that says something else ends the agreement.
   */
  private userAgreedSince(afterMessageId: string | null): boolean {
    let seen = afterMessageId === null;
    let agreed = false;
    for (const message of this.orchestrator.db.listAssistantMessages(HISTORY_LOOKBACK)) {
      if (!seen) {
        if (message.id === afterMessageId) seen = true;
        continue;
      }
      if (message.role === "user") agreed = agreementAtStart(message.text) === "yes";
    }
    return agreed;
  }

  /** Runs what the user agreed to. The proposal is spent before anything runs, so it runs once. */
  private async runPending(pending: PendingAction, toolName: string): Promise<{
    ok: boolean;
    result: unknown;
    action: AssistantActionResult;
  }> {
    if (pending.kind === "install") {
      try {
        const installed = await this.orchestrator.marketplace.install(pending.input);
        return {
          ok: true, result: { done: true, installed },
          action: { tool: toolName, ok: true, summary: `Installed ${installed.name}` },
        };
      } catch {
        return refused(toolName, "Marketplace installation failed");
      }
    }
    if (pending.kind === "tool") {
      // The replay is judged as its card was: with what the catalog said when the owner said yes.
      return this.executeTool(pending.toolName, pending.args, {
        skipConfirmPolicy: true,
        confirmedOperation: pending.openConnectorOperation,
      });
    }
    if (pending.kind === "create") {
      try {
        const schedule = this.orchestrator.schedules.create(pending.input);
        return {
          ok: true,
          result: { done: true, schedule: this.scheduleForModel(schedule) },
          action: {
            tool: toolName,
            ok: true,
            summary: `Scheduled task created: "${schedule.title}" (${describeScheduleTiming(schedule.timing)}, ${schedule.agentType})`,
          },
        };
      } catch (error) {
        return refused(toolName, error instanceof Error ? error.message : "The task could not be created");
      }
    }
    if (pending.kind === "delete") {
      const removed = this.orchestrator.schedules.delete(pending.scheduleId);
      const summary = removed ? `Deleted "${pending.title}"` : `Could not delete "${pending.title}"`;
      return {
        ok: removed,
        result: removed ? { done: true, deleted: pending.scheduleId } : { error: summary },
        action: { tool: toolName, ok: removed, summary },
      };
    }
    const { mission } = this.startAutonomousMission(pending.goal, pending.language);
    return {
      ok: true,
      result: { done: true, mission: { id: mission.id, goal: mission.goal, steps: mission.steps.length } },
      action: {
        tool: toolName,
        ok: true,
        summary: `Mission started: ${mission.goal} (${mission.steps.length} steps)`,
      },
    };
  }

  /** The reply to a bare "yes" or "no" that answers a proposal. The proposal is spent. */
  private async settlePending(
    pending: PendingAction,
    agreed: boolean,
    language: ResolvedLanguage,
    source: "voice" | "text",
  ): Promise<ReplyDraft> {
    this.pending = null;
    this.emitPendingProposal();
    const french = language !== "en";
    if (!agreed) {
      const text = french ? "D'accord, je n'en fais rien." : "All right, I am not doing it.";
      return { language, source, replyText: text, speechText: text, actions: [], missionId: null };
    }
    if (pending.kind === "mission") {
      return this.missionStarted(this.startAutonomousMission(pending.goal, language).mission, language, source);
    }
    const run = await this.runPending(
      pending,
      pending.kind === "tool" ? pending.toolName : pending.kind === "install" ? "install_skill" : pending.kind === "create" ? "create_schedule" : "delete_schedule",
    );
    if (!run.ok) {
      const reason = String((run.result as { error: string }).error);
      return {
        language,
        source,
        replyText: french ? `Je n'ai pas pu faire cela : ${reason}` : `I could not do that: ${reason}`,
        speechText: french ? "Je n'ai pas pu faire cela." : "I could not do that.",
        actions: [run.action],
        missionId: null,
      };
    }
    const text =
      pending.kind === "tool" || pending.kind === "install"
        ? french
          ? `C'est fait : ${run.action.summary}.`
          : `Done: ${run.action.summary}.`
        : pending.kind === "create"
          ? french
            ? `C'est fait : tâche « ${pending.title} » créée, ${describeTimingWords(pending.timing, "fr")}, avec ${String(pending.input.agentType)}.`
            : `Done: task "${pending.title}" created, ${describeTimingWords(pending.timing, "en")}, with ${String(pending.input.agentType)}.`
          : french
            ? `C'est fait : tâche « ${pending.title} » supprimée.`
            : `Done: task "${pending.title}" deleted.`;
    return { language, source, replyText: text, speechText: toSpeechText(text), actions: [run.action], missionId: null };
  }

  /** The reply that says a mission started, with the steps it was planned with. */
  private missionStarted(
    mission: AssistantMission,
    language: ResolvedLanguage,
    source: "voice" | "text" | "autonomous",
  ): ReplyDraft {
    const count = mission.steps.length;
    const steps = `${count} ${language === "en" ? "step" : "etape"}${count > 1 ? "s" : ""}`;
    return {
      language,
      source,
      replyText:
        language === "en"
          ? `Autonomous mission started (${steps}): ${mission.goal}`
          : `Mission autonome lancee (${steps}) : ${mission.goal}`,
      speechText:
        language === "en"
          ? `Mission started with ${steps}. I will report back when it finishes.`
          : `Mission lancee en ${steps}. Je te tiens au courant des que c'est termine.`,
      actions: [{ tool: "start_mission", ok: true, summary: `Mission ${mission.id} (${count} steps)` }],
      missionId: mission.id,
    };
  }

  /** What a tool none of the registries of the assistant knows: the outside services get the last word. */
  private async unknownTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; result: unknown; action: AssistantActionResult }> {
    const lent = this.integrations ? await this.integrations.perform(toolName, args) : null;
    return lent ?? refused(toolName, "Unknown tool");
  }

  /**
   * D8: remembers the permission a Computer Use tool of this turn found missing, read from the
   * text of its error. The reply of the turn then says what and where.
   */
  private notePermissionProblem(errorText: string): void {
    if (!errorText) return;
    const problem = permissionProblemOf(errorText);
    if (problem) this.turnPermissionProblem = problem;
  }

  /**
   * D8: the fact the model reads on a Computer Use answer that failed: when the error names a
   * permission, the fact names it in English with the page of System Settings that grants it.
   */
  private permissionNote(result: unknown): unknown {
    if (result && typeof result === "object" && "error" in result) {
      const errorText = String((result as { error?: unknown }).error ?? "");
      const problem = permissionProblemOf(errorText);
      if (problem) {
        const url = readinessSettingsUrl(problem);
        return {
          ...(result as Record<string, unknown>),
          note: `The macOS permission ${problem.replace("_", " ")} is missing for ThinnyTT${url ? `: its System Settings page is ${url}` : ""}.`,
        };
      }
    }
    return result;
  }

  // Tool Registry

  public async handleThinnyTool(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    if (!THINNY_CHANNEL_TOOL_NAMES.has(name)) {
      return { ok: false, error: `Unknown ThinnyTT tool. Known: ${[...THINNY_CHANNEL_TOOL_NAMES].join(", ")}.` };
    }
    // The tools that ride on the executor of the assistant: the same rules, the same cards of
    // proposal, the same guard of repeated calls the assistant itself answers to.
    const tools: Record<string, string> = {
      thinny_save_skill: "save_skill",
      thinny_save_subagent: "create_subagent",
      thinny_install_skill: "install_skill",
      thinny_save_command: "thinny_save_command",
      thinny_list_schedules: "list_schedules",
      thinny_create_schedule: "create_schedule",
      thinny_set_schedule_enabled: "set_schedule_enabled",
      thinny_delete_schedule: "delete_schedule",
      thinny_confirm_action: "confirm_action",
      thinny_list_actions: "list_actions",
      thinny_create_action: "create_action",
      thinny_list_commands: "list_commands",
    };
    if (tools[name]) {
      const result = await this.executeTool(tools[name]!, args);
      if (!result.ok) return { ok: false, error: result.action.summary };
      return { ok: true, result: result.result };
    }
    if (name === "thinny_run_connector") {
      // Only a tool an outside service lends today may run: the names come from the services.
      const known = this.integrations ? this.integrations.schemas().map((schema) => schema.name) : [];
      const tool = typeof args.tool === "string" ? args.tool.trim() : "";
      if (!tool || !known.includes(tool)) {
        return { ok: false, error: "No outside service lends that tool today. thinny_list_connectors gives the tools." };
      }
      const params = (args.params ?? {}) as Record<string, unknown>;
      if (!params || typeof params !== "object" || Array.isArray(params)) {
        return { ok: false, error: "params must be an object." };
      }
      const outcome = await this.executeTool(tool, params);
      if (!outcome.ok) return { ok: false, error: outcome.action.summary };
      return { ok: true, result: outcome.result };
    }
    return await handleThinnyAdminTool(
      {
        db: this.orchestrator.db,
        connectorToolNames: () => (this.integrations ? this.integrations.schemas().map((schema) => schema.name) : []),
        agentMatrix: () => this.orchestrator.agentMatrix(),
      },
      name,
      args,
    );
  }

  public async executeTool(
    toolName: string,
    args: Record<string, unknown>,
    options?: { skipConfirmPolicy?: boolean; confirmedOperation?: OpenConnectorOperation },
  ): Promise<{ ok: boolean; result: unknown; action: AssistantActionResult }> {
    // A model that repeats an action is stopped before it acts again.
    // An explicitly confirmed replay bypasses the duplicate-call loop guard.
    if (!options?.skipConfirmPolicy) {
      const verdict = this.loopGuard.check(toolName, args);
      if (verdict.blocked) {
        return {
          ok: false,
          result: { error: verdict.reason },
          action: { tool: toolName, ok: false, summary: verdict.reason },
        };
      }
    }
    // D13: a "montre moi" turn guides. The acting tools of Computer Use are refused for that
    // turn alone; the read-only ones (read the screen, find elements, guide marks) still run.
    if (this.guideTurn && GUIDE_TURN_REFUSED_TOOLS.has(toolName)) {
      const error = "Guide mode: this turn shows where the thing is, it does not act (guide_mode).";
      return {
        ok: false,
        result: { refused: true, reason: "guide_mode", error },
        action: { tool: toolName, ok: false, summary: error },
      };
    }
    // Policy lives in the server, not only the prompt: owner rules are enforced deterministically.
    const rules = this.orchestrator.db.listRules();
    const settings = this.orchestrator.db.getSettings();
    // What the catalog of OpenConnector says the action does, when one is named: read or write is
    // its word before the words of the id. A runtime out of reach says nothing, and null is passed on.
    // A confirmed replay is not asked again: it keeps the word its card was shown with.
    const openConnectorOperation =
      toolName !== OPEN_CONNECTOR_RUN_TOOL || typeof args.actionId !== "string" || !this.integrations?.openConnectorOperation
        ? null
        : options?.confirmedOperation !== undefined
          ? options.confirmedOperation
          : await this.integrations.openConnectorOperation(args.actionId);
    const goalSession = toolName === "set_goal" && typeof args.sessionId === "string"
      ? this.orchestrator.db.getSession(args.sessionId)
      : null;
    const goalObjective = goalSession ? normalizeGoalObjective(args.objective) : "";
    if (toolName === "set_goal" && !goalSession) return refused(toolName, "Session not found");
    if (goalSession && !goalObjective) return refused(toolName, "An objective is required");
    let verifyCommand: string | null = null;
    if (goalSession) {
      // Pin the command in the proposal so a later edit cannot change the approved verifier.
      const existing = this.orchestrator.db.getSessionGoal(goalSession.id);
      const inherited = existing?.objective === goalObjective ? existing?.verifyCommand : null;
      try {
        verifyCommand = normalizeGoalVerifyCommand(args.verifyCommand === undefined ? inherited : args.verifyCommand);
        args = { ...args, objective: goalObjective, verifyCommand };
      } catch (error) {
        return refused(toolName, error instanceof Error ? error.message : "Invalid goal verifier");
      }
    }
    const policy = evaluateOwnerPolicy({
      toolName,
      args,
      rules,
      standingInstruction: settings.standingInstruction,
      openConnectorOperation,
    });
    if (policy.decision === "deny") {
      return refused(toolName, policy.reason);
    }
    // Then what ThinnyTT asks by itself: an action of OpenConnector that modifies, until the owner allows it.
    const gate =
      verifyCommand
        ? { decision: "confirm" as const, text: `Allow this goal to run the verifier in the session folder? ${verifyCommand}` }
        : policy.decision === "confirm"
          ? { decision: "confirm" as const, text: policy.rule.text }
          : builtInToolGate(toolName, args, {
              openConnectorMutatingAllowed: settings.openConnectorMutatingAllowed,
              openConnectorOperation,
            });
    if (
      gate.decision === "confirm" &&
      !options?.skipConfirmPolicy &&
      toolName !== "install_skill" &&
      toolName !== "create_schedule" &&
      toolName !== "delete_schedule"
    ) {
      const targetHint =
        typeof args.title === "string" && args.title.trim()
          ? args.title.trim()
          : typeof args.session === "string" && args.session.trim()
            ? args.session.trim()
            : typeof args.project === "string" && args.project.trim()
              ? args.project.trim()
              : typeof args.prompt === "string" && args.prompt.trim()
                ? args.prompt.trim().slice(0, 80)
                : typeof args.actionId === "string" && args.actionId.trim()
                  ? args.actionId.trim()
                  : typeof args.url === "string" && args.url.trim()
                    ? args.url.trim()
                    : typeof args.app === "string" && args.app.trim()
                      ? args.app.trim()
                      : toolName;
      const pending = this.propose({
        kind: "tool",
        toolName,
        args,
        ruleText: gate.text,
        title: goalSession ? `Goal verifier: ${goalSession.title}` : `${toolName}: ${targetHint}`,
        what: `run ${toolName} (${targetHint})`,
        openConnectorOperation,
      });
      return {
        ok: true,
        result: {
          waiting: true,
          id: pending.id,
          action: pending.what,
          rule: gate.text,
          note: PROPOSAL_NOTE,
        },
        action: {
          tool: toolName,
          ok: true,
          summary: `Confirmation required by rule: "${gate.text}"`,
        },
      };
    }
    try {
      if (toolName === "create_command" && args.project) {
        const project = this.projectForSchedule(args.project);
        if (project.error) return refused(toolName, project.error);
        args = { ...args, projectId: project.id };
      }
      const automation = prepareAutomationTool(this.orchestrator.db, toolName, args, this.orchestrator.unattendedAgents());
      if (automation) {
        const { title, what } = automation;
        if (what && automation.args && !options?.skipConfirmPolicy) {
          const pending = this.propose({
            kind: "tool", toolName, args: automation.args, title, what, ruleText: what,
          });
          return {
            ok: true, result: { waiting: true, id: pending.id, action: pending.what, note: PROPOSAL_NOTE },
            action: { tool: toolName, ok: true, summary: title },
          };
        }
        return { ok: true, result: automation.run(), action: { tool: toolName, ok: true, summary: title } };
      }
      switch (toolName) {
        case "list_projects": {
          const projects = this.orchestrator.db.listProjects();
          return {
            ok: true,
            result: projects,
            action: { tool: toolName, ok: true, summary: `${projects.length} project(s)` },
          };
        }

        case "list_sessions": {
          const activeOnly = args.activeOnly === true;
          const sessions = this.orchestrator.listSessions(activeOnly ? { activeOnly: true } : {});
          return {
            ok: true,
            result: sessions,
            action: { tool: toolName, ok: true, summary: `${sessions.length} session(s)` },
          };
        }

        case "delegate":
        case "create_session": {
          const delegated = toolName === "delegate";
          const wanted = typeof args.name === "string" ? args.name.trim() : "";
          const task = typeof args.task === "string" ? args.task.trim() : "";
          if (delegated && (!wanted || !task)) {
            return {
              ok: false,
              result: { error: "A subagent name and task are required" },
              action: { tool: toolName, ok: false, summary: "Missing subagent or task" },
            };
          }
          const available = delegated ? this.orchestrator.db.listSubagents().filter((item) => item.available) : [];
          const needle = wanted.toLowerCase();
          const definition = available.find((item) => item.slug === needle)
            ?? available.find((item) => item.name.toLowerCase() === needle);
          if (delegated && !definition) {
            return {
              ok: false,
              result: { error: `No available subagent named "${wanted}". Available: ${available.map((item) => item.name).join(", ") || "none"}.` },
              action: { tool: toolName, ok: false, summary: "Unknown subagent" },
            };
          }
          if (delegated && args.agentType !== undefined &&
              !(typeof args.agentType === "string" &&
                (this.orchestrator.agentTypes() as string[]).includes(args.agentType))) {
            return refused(toolName, "Unknown agent type");
          }
          if (delegated && typeof args.agentType === "string" && isReadOnlyAgent(args.agentType as AgentType)) {
            return refused(toolName, "This agent reads its sessions without driving them");
          }
          const agentType = (args.agentType as AgentType | undefined) ?? settings.defaultAgent;
          const projectQuery = typeof args.project === "string" ? args.project : undefined;
          let projectId = typeof args.projectId === "string" ? args.projectId : undefined;
          let cwd = typeof args.cwd === "string" ? args.cwd : undefined;

          if (!projectId && projectQuery) {
            const found = this.orchestrator.db.findProjectByNameOrPath(projectQuery);
            if (found) {
              projectId = found.id;
              cwd = found.path;
            }
          }
          if (!projectId && !cwd) {
            const firstProject = this.orchestrator.db.listProjects()[0];
            if (firstProject) {
              projectId = firstProject.id;
              cwd = firstProject.path;
            } else {
              cwd = delegated ? workspacePathOf(this.orchestrator.db.dbPath) : process.cwd();
            }
          }

          const prompt = delegated ? task : typeof args.prompt === "string" ? args.prompt : undefined;
          const prefix = settings.language === "en" ? "Subagent" : "Sous-agent";
          const title = definition
            ? `${prefix} ${definition.name} : ${task.slice(0, 80)}`
            : typeof args.title === "string" ? args.title : undefined;
          const { session } = await this.orchestrator.createSession({
            projectId,
            cwd,
            agentType,
            title,
            prompt,
            model: definition?.model || undefined,
            subagentSlug: definition?.slug,
          });
          // A session that works is told when its turn ends: this reply does not wait for it.
          if (prompt) this.watchLaunchedSession(session.id, prompt);
          return {
            ok: true,
            result: session,
            action: {
              tool: toolName,
              ok: true,
              summary: definition ? `Delegated to "${definition.name}" in session "${session.title}"`
                : `Created ${session.agentType} session "${session.title}" on ${session.projectName}`,
              sessionId: session.id,
              projectId: session.projectId ?? undefined,
              agentType: session.agentType,
            },
          };
        }

        case "continue_session":
        case "send_order": {
          const sessionRef = String(args.sessionId ?? args.session ?? "");
          const prompt = String(args.prompt ?? args.order ?? "").trim();
          const target = this.findSession(sessionRef);
          if (!target) {
            return {
              ok: false,
              result: { error: `Session not found: ${sessionRef}` },
              action: { tool: toolName, ok: false, summary: `Session not found: ${sessionRef}` },
            };
          }
          if (!prompt) {
            return {
              ok: false,
              result: { error: "Prompt is required" },
              action: { tool: toolName, ok: false, summary: "Missing order text" },
            };
          }
          const { session } = await this.orchestrator.dispatchOrder(target.id, prompt);
          // The order is told when its turn ends: this reply does not wait for it.
          this.watchLaunchedSession(session.id, prompt);
          return {
            ok: true,
            result: session,
            action: {
              tool: toolName,
              ok: true,
              summary: `Sent order to "${session.title}"`,
              sessionId: session.id,
              agentType: session.agentType,
            },
          };
        }

        case "read_session_progress": {
          const sessionRef = String(args.sessionId ?? args.session ?? "");
          const target = this.findSession(sessionRef);
          if (!target) {
            return {
              ok: false,
              result: { error: "Session not found" },
              action: { tool: toolName, ok: false, summary: "Session not found" },
            };
          }
          const messages = this.orchestrator.db.listMessages(target.id, 15);
          return {
            ok: true,
            result: { session: target, recentMessages: messages.slice(-6) },
            action: {
              tool: toolName,
              ok: true,
              summary: `${target.title}: ${target.status}`,
              sessionId: target.id,
              agentType: target.agentType,
            },
          };
        }

        case "approve_request":
        case "deny_request": {
          const decision = toolName === "approve_request" ? "allow" : "deny";
          const approvalId = typeof args.approvalId === "string" ? args.approvalId : "";
          const pending = this.orchestrator.db.listApprovals("pending");
          const target = approvalId
            ? pending.find((a) => a.id === approvalId) ?? this.orchestrator.db.getApproval(approvalId)
            : pending[0];
          if (!target) {
            return {
              ok: false,
              result: { error: "No pending approval found" },
              action: { tool: toolName, ok: false, summary: "No pending approval" },
            };
          }
          const resolved = this.orchestrator.resolveApproval(
            target.id,
            decision,
            typeof args.note === "string" ? args.note : undefined,
          );
          return {
            ok: Boolean(resolved),
            result: resolved,
            action: {
              tool: toolName,
              ok: Boolean(resolved),
              summary: `${decision === "allow" ? "Approved" : "Denied"} ${target.toolName}`,
              sessionId: target.sessionId,
            },
          };
        }

        case "close_session": {
          const sessionRef = String(args.sessionId ?? args.session ?? "");
          const target = this.findSession(sessionRef);
          if (!target) {
            return {
              ok: false,
              result: { error: "Session not found" },
              action: { tool: toolName, ok: false, summary: "Session not found" },
            };
          }
          const closed = await this.orchestrator.closeSession(target.id);
          return {
            ok: Boolean(closed),
            result: closed,
            action: {
              tool: toolName,
              ok: Boolean(closed),
              summary: `Closed "${target.title}"`,
              sessionId: target.id,
            },
          };
        }

        case "archive_session": {
          const sessionRef = String(args.sessionId ?? args.session ?? "");
          const target = this.findSession(sessionRef);
          if (!target) {
            return {
              ok: false,
              result: { error: "Session not found" },
              action: { tool: toolName, ok: false, summary: "Session not found" },
            };
          }
          const archived = await this.orchestrator.archiveSession(target.id);
          return {
            ok: Boolean(archived),
            result: archived,
            action: {
              tool: toolName,
              ok: Boolean(archived),
              summary: `Archived "${target.title}"`,
              sessionId: target.id,
            },
          };
        }

        case "get_git_diff": {
          const ref = String(args.sessionId ?? args.project ?? "");
          const session = ref ? this.findSession(ref) : null;
          const project = !session && ref ? this.orchestrator.db.findProjectByNameOrPath(ref) : null;
          const cwd = session?.cwd ?? project?.path ?? this.orchestrator.db.listProjects()[0]?.path ?? process.cwd();
          const diff = await getGitDiff(cwd, 6000);
          return {
            ok: true,
            result: { cwd, diff: diff || "(no changes)" },
            action: { tool: toolName, ok: true, summary: `Checked git diff in ${cwd}` },
          };
        }

        case "get_weather": {
          const city = String(args.city ?? "Rennes").trim();
          const lang: ResolvedLanguage = args.language === "en" ? "en" : "fr";
          const weather = await fetchLiveWeather(city, lang);
          if (!weather.ok) {
            return {
              ok: false,
              result: { error: weather.error },
              action: { tool: toolName, ok: false, summary: weather.error },
            };
          }
          return {
            ok: true,
            result: weather,
            action: { tool: toolName, ok: true, summary: weather.summary },
          };
        }

        case "computer_run_command": {
          // The assistant has no shell of its own: this is how it knows what a command printed.
          const app = typeof args.app === "string" && args.app.trim() ? args.app.trim() : "Terminal";
          const res = await this.orchestrator.computerUse.runCommand({
            command: typeof args.command === "string" ? args.command : "",
            app,
            waitMs: typeof args.waitMs === "number" ? args.waitMs : undefined,
          });
          // A command that runs still is told when it ends: this reply does not wait for it.
          if (res.ok && res.stillRunning && res.typed) this.watchRunningCommand(app, res.typed);
          const firstLine = res.output.split("\n")[0] ?? "";
          return {
            ok: res.ok,
            result: res.ok
              ? {
                  output: res.output,
                  exitCode: res.exitCode,
                  stillRunning: res.stillRunning,
                  truncated: res.truncated,
                  totalChars: res.totalChars,
                  durationMs: res.durationMs,
                }
              : { error: res.error },
            action: {
              tool: toolName,
              ok: res.ok,
              summary: res.ok
                ? res.stillRunning
                  ? `still running after ${Math.round(res.durationMs / 1000)} s`
                  : `exit ${res.exitCode ?? "?"}: ${truncateSummary(firstLine, 80) || "no output"}`
                : (res.error ?? "Command not run"),
            },
          };
        }

        case "computer_status": {
          const status = await this.orchestrator.computerUse.getStatus();
          if (!status.available) this.notePermissionProblem(status.error ?? "");
          return {
            ok: status.available,
            result: this.permissionNote(status),
            action: {
              tool: toolName,
              ok: status.available,
              summary: `Accessibility=${status.accessibility ? "ok" : "missing"}, Screen=${status.screenRecording ? "ok" : "missing"}`,
            },
          };
        }

        case "computer_batch": {
          const req = computerBatchFromTool(args);
          const res = await this.orchestrator.computerUse.executeBatch(req);
          if (!res.ok) this.notePermissionProblem(res.error ?? "");
          return {
            ok: res.ok,
            // The steps that could not be read are named, so the model sees where it went wrong.
            result: req.dropped.length > 0 ? { ...res, dropped: req.dropped } : this.permissionNote(res),
            action: {
              tool: toolName,
              ok: res.ok,
              summary: res.ok
                ? `${res.completed}/${res.total} steps (${res.durationMs} ms)`
                : (res.error ?? `${res.completed}/${res.total} steps`),
            },
          };
        }

        case "computer_list_apps":
        case "computer_list_windows":
        case "computer_read_ui":
        case "computer_find_elements":
        case "computer_click_element":
        case "computer_guide":
        case "computer_screenshot":
        case "computer_open_app":
        case "computer_open_url":
        case "computer_click":
        case "computer_type":
        case "computer_key":
        case "computer_scroll": {
          const req = computerRequestFromTool(toolName, args);
          if (!req) {
            return {
              ok: false,
              result: { error: "Unsupported Computer Use tool" },
              action: { tool: toolName, ok: false, summary: "Unsupported Computer Use tool" },
            };
          }
          const res = await this.orchestrator.computerUse.executeAction(req);
          if (!res.ok) this.notePermissionProblem(res.error ?? "");
          return {
            ok: res.ok,
            result: res.ok ? res.data : this.permissionNote({ error: res.error }),
            action: {
              tool: toolName,
              ok: res.ok,
              summary: res.ok ? `${req.action} ok` : (res.error ?? `${req.action} failed`),
            },
          };
        }

        case "list_schedules": {
          const tasks = this.orchestrator.schedules.list().map((task) => this.scheduleForModel(task));
          return {
            ok: true,
            result: tasks,
            action: { tool: toolName, ok: true, summary: `${tasks.length} task(s)` },
          };
        }

        case "list_actions": {
          const project = this.projectNamed(args.project);
          if (!project) return refused(toolName, this.projectError(args.project));
          const view = (await this.orchestrator.actionsOf(project.id)) ?? { actions: [], doneMore: 0, sessions: [] };
          return {
            ok: true,
            result: {
              project: project.name,
              counts: countActions(view.actions),
              doneMore: view.doneMore,
              actions: view.actions.map((action) => ({ id: action.id, title: action.title, status: action.status, stage: action.stage, branch: action.branch, session: action.sessionId })),
            },
            action: { tool: toolName, ok: true, summary: `${view.actions.length} action${view.actions.length > 1 ? "s" : ""} in ${project.name}` },
          };
        }

        case "create_action": {
          const project = this.projectNamed(args.project);
          if (!project) return refused(toolName, this.projectError(args.project));
          const title = typeof args.title === "string" ? args.title : "";
          if (!title.trim()) return refused(toolName, "Title required");
          const outcome = this.orchestrator.createAction(project.id, {
            title,
            details: typeof args.details === "string" ? args.details : undefined,
            stage: typeof args.stage === "string" ? (args.stage as WorkStage) : undefined,
            branch: typeof args.branch === "string" ? args.branch : undefined,
          });
          if (!outcome || !outcome.ok) return refused(toolName, outcome?.error ?? "Project not found");
          return {
            ok: true,
            result: { id: outcome.action.id, title: outcome.action.title, status: outcome.action.status },
            action: { tool: toolName, ok: true, summary: `action created: ${outcome.action.title}` },
          };
        }

        case "move_action": {
          const id = typeof args.id === "string" ? args.id.trim() : "";
          const status = typeof args.status === "string" ? args.status : "";
          if (!id || !status) return refused(toolName, "Action id and status required");
          const outcome = await this.orchestrator.moveAction(id, status, null);
          if (!outcome) return refused(toolName, "Action not found");
          if (!outcome.ok) return refused(toolName, outcome.error);
          const moved = outcome.view.actions.find((item) => item.id === id);
          return {
            ok: true,
            result: { id, status: moved?.status ?? status },
            action: { tool: toolName, ok: true, summary: `action moved to ${moved?.status ?? status}` },
          };
        }

        case "search_skills": {
          const results = await this.orchestrator.marketplace.search(typeof args.query === "string" ? args.query : "");
          return { ok: true, result: { results }, action: { tool: toolName, ok: true, summary: `${results.length} skill results` } };
        }
        case "read_skill": {
          const reading = await this.orchestrator.marketplace.read(marketplaceInput(args));
          // Return inspection facts and the pinned draft to the model, with the raw prose kept in the settings reader.
          const rankWords = { clear: "nothing to report", read: "worth a read", verify: "check before installing" };
          return {
            ok: true, result: { draft: reading.draft, files: reading.files, scan: reading.scan, rank: rankWords[reading.scan.rank] },
            action: { tool: toolName, ok: true, summary: rankWords[reading.scan.rank] },
          };
        }
        case "install_skill": {
          const proposal = await this.proposeMarketplaceInstall(marketplaceInput(args));
          return {
            ok: true, result: { waiting: true, ...proposal, note: PROPOSAL_NOTE },
            action: { tool: toolName, ok: true, summary: proposal.action },
          };
        }

        case "create_schedule": {
          // Checked in full, then proposed: what the user agrees to is what will run. Nothing is
          // created here, only once the user said yes.
          const project = this.projectForSchedule(args.project);
          if (project.error) return refused(toolName, project.error);
          let timing: ScheduleTiming;
          try {
            timing = normalizeScheduleTiming(args.timing, new Date(this.now()));
          } catch (error) {
            return refused(toolName, error instanceof Error ? error.message : "The timing cannot be read");
          }
          const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
          if (!prompt) return refused(toolName, "A prompt is required");
          const agentType = scheduleAgentType(args.agentType, this.orchestrator.db.getSettings().defaultAgent);
          const title = (typeof args.title === "string" && args.title.trim()) || prompt.slice(0, 60);
          const input: ScheduleInput = {
            title,
            prompt,
            agentType,
            timing,
            projectId: project.id,
            target: args.target === "new" ? "new" : "reuse",
            onlyWhenChanged: args.onlyWhenChanged === true,
          };
          const pending = this.propose({
            kind: "create",
            input,
            timing,
            title,
            what: `create the scheduled task "${title}" (${describeScheduleTiming(timing)}, ${agentType})`,
          });
          return {
            ok: true,
            result: { waiting: true, id: pending.id, action: pending.what, note: PROPOSAL_NOTE },
            action: {
              tool: toolName,
              ok: true,
              summary: `Scheduled task proposed: "${title}" (${describeScheduleTiming(timing)}, ${agentType})`,
            },
          };
        }

        case "set_schedule_enabled": {
          const found = this.findSchedule(args.id);
          if (found.error || !found.schedule) return refused(toolName, found.error ?? "No task was given");
          const enabled = args.enabled === true;
          const updated = this.orchestrator.schedules.update(found.schedule.id, { enabled });
          if (!updated) return refused(toolName, `Could not update "${found.schedule.title}"`);
          const summary = `${enabled ? "Resumed" : "Paused"} "${updated.title}"`;
          return {
            ok: true,
            result: { schedule: this.scheduleForModel(updated) },
            action: { tool: toolName, ok: true, summary },
          };
        }

        case "delete_schedule": {
          const found = this.findSchedule(args.id);
          if (found.error || !found.schedule) return refused(toolName, found.error ?? "No task was given");
          // Proposed, not done: the task goes only once the user said yes.
          const title = found.schedule.title;
          const pending = this.propose({
            kind: "delete",
            scheduleId: found.schedule.id,
            title,
            what: `delete the scheduled task "${title}"`,
          });
          return {
            ok: true,
            result: { waiting: true, id: pending.id, action: pending.what, note: PROPOSAL_NOTE },
            action: { tool: toolName, ok: true, summary: `Deletion proposed: "${title}"` },
          };
        }

        case "confirm_action": {
          const pending = this.livePending();
          if (!pending || pending.id !== args.id) {
            return refused(
              toolName,
              "Nothing is waiting for a confirmation: propose the action again, and wait for the user to agree.",
            );
          }
          if (args.accepted !== true) {
            this.pending = null;
            this.emitPendingProposal();
            return {
              ok: true,
              result: { cancelled: true },
              action: { tool: toolName, ok: true, summary: `Dropped: ${pending.what}` },
            };
          }
          // The agreement is read in the thread, in the words of the user: never in what the model says.
          if (!this.userAgreedSince(pending.afterMessageId)) {
            return refused(
              toolName,
              `The user has not agreed yet. Ask about "${pending.title}" and wait for their answer: ` +
                "confirm_action runs only in a later turn, after their message started with a yes.",
            );
          }
          // Spent before it runs, so it runs once.
          this.pending = null;
          this.emitPendingProposal();
          return await this.runPending(pending, toolName);
        }

        case "list_rules": {
          const rules = this.orchestrator.db.listRules();
          const standing = this.orchestrator.db.getSettings().standingInstruction;
          return {
            ok: true,
            result: { standingInstruction: standing, rules },
            action: { tool: toolName, ok: true, summary: `${rules.length} rule(s)` },
          };
        }

        case "add_rule": {
          const text = typeof args.text === "string" ? args.text.trim() : "";
          if (!text) return refused(toolName, "Rule text is required");
          const category = normalizeRuleCategory(args.category);
          const created = this.orchestrator.db.addRule({ text, category }, new Date(this.now()));
          if (!created) return refused(toolName, "Could not save rule");
          this.orchestrator.emit({ type: "rules.updated", payload: this.orchestrator.db.listRules() });
          return {
            ok: true,
            result: created,
            action: { tool: toolName, ok: true, summary: `Rule added: ${created.text.slice(0, 60)}` },
          };
        }

        case "delete_rule": {
          const id = typeof args.id === "string" ? args.id.trim() : "";
          const removed = id ? this.orchestrator.db.deleteRule(id) : false;
          if (!removed) return refused(toolName, "Rule not found");
          this.orchestrator.emit({ type: "rules.updated", payload: this.orchestrator.db.listRules() });
          return {
            ok: true,
            result: { deleted: id },
            action: { tool: toolName, ok: true, summary: `Rule removed` },
          };
        }

        case "list_learned_skills": {
          const skills = this.orchestrator.db.listLearnedSkills();
          return {
            ok: true,
            result: skills.map((s) => ({
              id: s.id,
              name: s.name,
              description: s.description,
              version: s.version,
              stale: s.stale,
            })),
            action: { tool: toolName, ok: true, summary: `${skills.length} learned skill(s)` },
          };
        }

        case "thinny_save_command": {
          const outcome = this.orchestrator.saveCommandFromAgent({
            name: typeof args.name === "string" ? args.name : "",
            description: typeof args.description === "string" ? args.description : undefined,
            template: typeof args.template === "string" ? args.template : "",
          });
          if (!outcome.ok) return refused(toolName, outcome.error);
          return {
            ok: true, result: outcome.command,
            action: { tool: toolName, ok: true, summary: `Command saved: /${outcome.command.name}` },
          };
        }
        case "save_skill": {
          const outcome = this.orchestrator.saveSkill(args);
          if (!outcome.ok) return refused(toolName, outcome.error);
          const { saved } = outcome;
          return {
            ok: true, result: saved,
            action: { tool: toolName, ok: true, summary: `Skill saved: ${saved.name} (${saved.path}, ${saved.replaced ? "replaced" : "new"})` },
          };
        }
        case "promote_learned_skill": {
          const outcome = this.orchestrator.promoteLearnedSkill(typeof args.name === "string" ? args.name : "");
          if (!outcome.ok) return refused(toolName, outcome.error);
          return {
            ok: true, result: { skill: outcome.skill, saved: outcome.saved },
            action: { tool: toolName, ok: true, summary: `Skill promoted: "${outcome.skill.name}" written to ${outcome.saved.path}` },
          };
        }
        case "create_subagent": {
          const outcome = this.orchestrator.createSubagentByHand(args);
          if (!outcome.ok) return refused(toolName, outcome.error);
          const { subagent } = outcome;
          return {
            ok: true, result: subagent,
            action: { tool: toolName, ok: true, summary: `Subagent "${subagent.name}" written (slug ${subagent.slug})` },
          };
        }
        case "set_goal": {
          if (!goalSession || !goalObjective) return refused(toolName, "A session and objective are required");
          const goal = this.orchestrator.setSessionGoal(goalSession.id, {
            objective: goalObjective,
            verifyCommand,
            maxRounds: typeof args.maxRounds === "number" ? args.maxRounds : undefined,
            maxCostUsd: typeof args.maxCostUsd === "number" ? args.maxCostUsd : undefined,
            maxMinutes: typeof args.maxMinutes === "number" ? args.maxMinutes : undefined,
          });
          const caps = `${goal.maxRounds} rounds, ${goal.maxCostUsd ?? settings.goalMaxCostUsd} USD, ${goal.maxMinutes ?? settings.goalMaxMinutes} min`;
          return {
            ok: true, result: goal,
            action: { tool: toolName, ok: true, sessionId: goalSession.id, summary: `Goal set on "${goalSession.title}": ${goal.objective} (caps: ${caps})` },
          };
        }
        case "save_learned_skill": {
          const name = typeof args.name === "string" ? args.name.trim() : "";
          const body = typeof args.body === "string" ? args.body.trim() : "";
          const description = typeof args.description === "string" ? args.description.trim() : "";
          if (!name || !body) return refused(toolName, "Skill name and body are required");
          const saved = this.orchestrator.db.upsertLearnedSkill({ name, description, body }, new Date(this.now()));
          if (!saved) return refused(toolName, "Could not save learned skill");
          this.orchestrator.emit({ type: "learned_skills.updated", payload: this.orchestrator.db.listLearnedSkills() });
          return {
            ok: true,
            result: saved,
            action: { tool: toolName, ok: true, summary: `Saved skill "${saved.name}" (v${saved.version})` },
          };
        }

        case "get_usage_summary": {
          const month = typeof args.month === "string" ? args.month : null;
          const nowDate = new Date(this.now());
          const range = monthRange(month, nowDate);
          const settings = this.orchestrator.db.getSettings();
          const scheduledIds = new Set(
            this.orchestrator.schedules.list().map((s) => s.sessionId).filter((id): id is string => Boolean(id)),
          );
          const turns = this.orchestrator.db.listTurnUsageWithSessions(range.startIso, range.endIso).map((t) => ({
            ...t,
            isScheduled: t.sessionId !== null && scheduledIds.has(t.sessionId),
          }));
          const report = buildUsageReport({
            month: range.month,
            turns,
            monthlyBudgetUsd: settings.monthlyBudgetUsd,
            taskCheckInUsd: settings.taskCheckInUsd,
            now: nowDate,
          });
          return {
            ok: true,
            result: report,
            action: {
              tool: toolName,
              ok: true,
              summary: `${report.month}: $${report.spentUsd.toFixed(2)} spent`,
            },
          };
        }

        case "set_spending_limit": {
          const raw = args.monthlyBudgetUsd;
          const nextLimit =
            raw === null || raw === "" || raw === 0
              ? null
              : typeof raw === "number" && Number.isFinite(raw) && raw > 0
                ? raw
                : null;
          const updated = this.orchestrator.updateSettings({ monthlyBudgetUsd: nextLimit });
          return {
            ok: true,
            result: { monthlyBudgetUsd: updated.monthlyBudgetUsd },
            action: {
              tool: toolName,
              ok: true,
              summary:
                updated.monthlyBudgetUsd !== null
                  ? `Monthly limit set to $${updated.monthlyBudgetUsd.toFixed(2)}`
                  : "Monthly limit removed",
            },
          };
        }

        case "read_inbox": {
          if (!this.inboxReader) {
            return refused(
              toolName,
              "Outlook connector is not connected. Computer Use remains available if you want to read the mailbox in the browser.",
            );
          }
          const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? args.limit : 10;
          const unreadOnly = args.unreadOnly === true;
          const res = await this.inboxReader({ limit, unreadOnly });
          if (!res.ok) {
            return refused(
              toolName,
              `${res.error}. Computer Use remains available if you want to read Outlook in the browser.`,
            );
          }
          return {
            ok: true,
            result: { count: res.messages.length, messages: res.messages },
            action: { tool: toolName, ok: true, summary: `${res.messages.length} email(s)` },
          };
        }

        default:
          return this.unknownTool(toolName, args);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        result: { error: message },
        action: { tool: toolName, ok: false, summary: message },
      };
    }
  }

  private findSession(query: string): SessionRecord | null {
    const trimmed = query.trim();
    const sessions = this.orchestrator.listSessions();
    if (!trimmed) {
      return sessions.find(isSessionVisibleInSlime) ?? sessions[0] ?? null;
    }

    const byId = this.orchestrator.db.getSession(trimmed);
    if (byId) return byId;

    const lower = trimmed.toLowerCase();
    return (
      sessions.find((s) => s.title.toLowerCase() === lower) ??
      sessions.find((s) => s.title.toLowerCase().includes(lower)) ??
      sessions.find((s) => s.projectName.toLowerCase().includes(lower)) ??
      sessions.find((s) => s.agentType === lower) ??
      null
    );
  }

  // Autonomous Mission Runner

  public startAutonomousMission(
    goal: string,
    language: ResolvedLanguage,
  ): { mission: AssistantMission; completionPromise: Promise<AssistantMission> } {
    const now = new Date().toISOString();
    const planned = this.planStepsDeterministic(goal);
    const steps: MissionStep[] = planned.map((step) => ({
      id: crypto.randomUUID(),
      title: step.title,
      agentType: step.agentType,
      projectPath: step.projectPath,
      sessionId: null,
      status: "pending",
      attempts: 0,
      lastOutput: "",
    }));

    const mission: AssistantMission = {
      id: crypto.randomUUID(),
      goal,
      language,
      status: "running",
      steps,
      summary:
        language === "en"
          ? `Running ${steps.length} planned step(s)`
          : `Execution de ${steps.length} etape(s) planifiee(s)`,
      createdAt: now,
      updatedAt: now,
    };

    this.missionPlans.set(mission.id, planned);
    this.orchestrator.db.upsertMission(mission);
    this.orchestrator.emit({ type: "assistant.mission_updated", payload: mission });

    const completionPromise = this.executeMissionLoop(mission, planned, 0);
    this.missionPromises.set(mission.id, completionPromise);
    void completionPromise.finally(() => {
      if (this.missionPromises.get(mission.id) === completionPromise) {
        this.missionPromises.delete(mission.id);
      }
      this.stoppedMissions.delete(mission.id);
    });

    return { mission, completionPromise };
  }

  private planStepsDeterministic(goal: string): PlannedStep[] {
    const settings = this.orchestrator.db.getSettings();
    const projects = this.orchestrator.db.listProjects();
    const fallbackProjectPath = projects[0]?.path ?? process.cwd();

    const segments = goal
      .split(/\s*(?:;|(?:\bet\s+ensuite\b)|(?:\bpuis\b)|(?:\band\s+then\b)|(?:\bthen\b))\s*/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const rawSteps = segments.length > 0 ? segments : [goal];

    return rawSteps.map((segment) => {
      const detectedAgent = extractAgentFromText(segment) ?? settings.defaultAgent;
      let matchedProjectPath = fallbackProjectPath;
      for (const proj of projects) {
        if (segment.toLowerCase().includes(proj.name.toLowerCase())) {
          matchedProjectPath = proj.path;
          break;
        }
      }
      return {
        title: truncateSummary(segment, 80),
        agentType: detectedAgent,
        projectPath: matchedProjectPath,
        prompt: segment,
      };
    });
  }

  private async executeMissionLoop(
    mission: AssistantMission,
    planned: PlannedStep[],
    startIndex = 0,
    initialOverridePrompt?: string,
  ): Promise<AssistantMission> {
    const maxRetries = Math.max(0, this.orchestrator.db.getSettings().assistantMaxRetries);

    for (let i = startIndex; i < mission.steps.length; i++) {
      if (this.stoppedMissions.has(mission.id)) {
        return this.orchestrator.db.getMission(mission.id) ?? mission;
      }

      const step = mission.steps[i]!;
      if (step.status === "completed") {
        continue;
      }
      const plan = planned[i] ?? {
        title: step.title,
        agentType: step.agentType,
        projectPath: step.projectPath,
        prompt: step.title,
      };
      step.status = "running";
      mission.updatedAt = new Date().toISOString();
      this.orchestrator.db.upsertMission(mission);
      this.orchestrator.emit({ type: "assistant.mission_updated", payload: mission });

      let sessionId = step.sessionId;
      if (sessionId && this.orchestrator.db.getSession(sessionId)) {
        // A session that failed before goes back at rest; the step sends it its order below.
        this.orchestrator.resetFailedSession(sessionId);
      } else {
        const project = this.orchestrator.db.getProjectByPath(plan.projectPath);
        const created = await this.orchestrator.createSession({
          projectId: project?.id,
          cwd: plan.projectPath,
          agentType: plan.agentType,
          title: step.title,
          missionId: mission.id,
        });
        sessionId = created.session.id;
        step.sessionId = sessionId;
      }

      let stepSucceeded = false;
      const basePrompt =
        i === startIndex && initialOverridePrompt && initialOverridePrompt.trim().length > 0
          ? initialOverridePrompt.trim()
          : plan.prompt;
      let currentPrompt = basePrompt;
      let lastError = "";

      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        if (this.stoppedMissions.has(mission.id)) {
          return this.orchestrator.db.getMission(mission.id) ?? mission;
        }

        step.attempts += 1;
        mission.updatedAt = new Date().toISOString();
        this.orchestrator.db.upsertMission(mission);
        this.orchestrator.emit({ type: "assistant.mission_updated", payload: mission });

        const { turnPromise } = await this.orchestrator.dispatchOrder(sessionId, currentPrompt, {
          taskRecap: true,
        });
        const result = await turnPromise;

        if (result.ok) {
          step.status = "completed";
          step.lastOutput = summarizeTurnOutput(result.outputText || result.summary, 240);
          stepSucceeded = true;
          break;
        }

        lastError = result.error ?? result.summary ?? "Unknown error";
        step.lastOutput = truncateSummary(`Attempt ${step.attempts} failed: ${lastError}`, 240);

        if (attempt <= maxRetries) {
          currentPrompt =
            mission.language === "en"
              ? `The previous attempt failed with error: ${lastError}. Please diagnose and retry: ${basePrompt}`
              : `La tentative precedente a echoue avec l'erreur : ${lastError}. Corrige le probleme et reessaie : ${basePrompt}`;
        }
      }

      if (!stepSucceeded) {
        step.status = "failed";
        mission.status = "waiting_human";
        mission.summary =
          mission.language === "en"
            ? `Escalation required: step "${step.title}" failed after ${step.attempts} attempt(s): ${lastError}. Retry or skip this step to resume the mission.`
            : `Intervention requise : l'etape "${step.title}" a echoue apres ${step.attempts} tentative(s) : ${lastError}. Relance ou passe cette etape pour reprendre la mission.`;
        mission.updatedAt = new Date().toISOString();
        this.orchestrator.db.upsertMission(mission);
        this.orchestrator.emit({ type: "assistant.mission_updated", payload: mission });

        const speech =
          mission.language === "en"
            ? `Mission paused. Step ${step.title} failed after ${step.attempts} attempts and needs your input.`
            : `Mission en pause. L'etape ${step.title} a echoue apres ${step.attempts} tentatives et demande ton intervention.`;

        this.finalizeReply({
          language: mission.language,
          source: "autonomous",
          replyText: mission.summary,
          speechText: speech,
          actions: [
            {
              tool: "mission_escalate",
              ok: false,
              summary: mission.summary,
              sessionId: step.sessionId ?? undefined,
            },
          ],
          missionId: mission.id,
        });
        return mission;
      }

      mission.updatedAt = new Date().toISOString();
      this.orchestrator.db.upsertMission(mission);
      this.orchestrator.emit({ type: "assistant.mission_updated", payload: mission });
    }

    if (this.stoppedMissions.has(mission.id)) {
      return this.orchestrator.db.getMission(mission.id) ?? mission;
    }

    this.missionPlans.delete(mission.id);
    mission.status = "completed";
    const stepBullets = mission.steps.map((s) => `- ${s.title}: ${s.lastOutput || "OK"}`).join("\n");
    mission.summary =
      mission.language === "en"
        ? `Mission completed (${mission.steps.length}/${mission.steps.length} steps).\n${stepBullets}`
        : `Mission terminee (${mission.steps.length}/${mission.steps.length} etapes).\n${stepBullets}`;
    mission.updatedAt = new Date().toISOString();
    this.orchestrator.db.upsertMission(mission);
    this.orchestrator.emit({ type: "assistant.mission_updated", payload: mission });

    const speech =
      mission.language === "en"
        ? `Mission completed. All ${mission.steps.length} step${mission.steps.length > 1 ? "s" : ""} succeeded.`
        : `Mission terminee. Les ${mission.steps.length} etape${mission.steps.length > 1 ? "s ont reussi" : " a reussi"}.`;

    this.finalizeReply({
      language: mission.language,
      source: "autonomous",
      replyText: mission.summary,
      speechText: speech,
      actions: mission.steps.map((s) => ({
        tool: "mission_step",
        ok: s.status !== "failed",
        summary: s.title,
        sessionId: s.sessionId ?? undefined,
        agentType: s.agentType,
      })),
      missionId: mission.id,
    });

    return mission;
  }

  // Deterministic FR/EN Intent Parser

  /**
   * When server-side owner policy holds a mutating tool for explicit user confirmation,
   * `executeTool` returns `{ ok: true, result: { waiting: true, action, rule } }`.
   * Deterministic branches must surface that confirmation prompt instead of reporting success.
   */
  private waitingConfirmationReply(
    exec: { ok: boolean; result: unknown; action: AssistantActionResult },
    language: ResolvedLanguage,
  ): { replyText: string; speechText: string; actions: AssistantActionResult[] } | null {
    const res =
      exec.result && typeof exec.result === "object"
        ? (exec.result as Record<string, unknown>)
        : null;
    if (!exec.ok || res?.waiting !== true) return null;
    const actionDesc =
      typeof res.action === "string" && res.action.trim()
        ? res.action.trim()
        : exec.action.summary;
    const ruleText =
      typeof res.rule === "string" && res.rule.trim() ? res.rule.trim() : null;
    const replyText =
      language === "en"
        ? `Confirmation required before I ${actionDesc}${ruleText ? ` (rule: "${ruleText}")` : ""}. Say "yes" or click Confirm.`
        : `Accord requis avant d'exécuter « ${actionDesc} »${ruleText ? ` (règle : « ${ruleText} »)` : ""}. Dis « oui » ou clique sur Confirmer.`;
    const speechText =
      language === "en"
        ? "Confirmation required by your rules. Say yes to confirm."
        : "Confirmation requise selon tes règles. Dis oui pour confirmer.";
    return {
      replyText,
      speechText,
      actions: [exec.action],
    };
  }

  private async routeDeterministic(
    rawText: string,
    language: ResolvedLanguage,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[]; missionId?: string | null }> {
    const text = rawText.trim();
    const lower = text.toLowerCase();

    // The day to prepare: a short order of its own, nothing else in the message.
    if (PREPARE_REQUEST.test(text) && this.preparer) {
      const prepared = await this.preparer(language);
      if (prepared) {
        return {
          replyText: prepared.replyText,
          speechText: prepared.speechText,
          actions: [{ tool: "read_inbox", ok: true, summary: "Preparation" }],
        };
      }
    }

    // 1. Approve / Deny pending approvals
    if (/^(valide|approuve|accepte|oui\s+valide|approve|allow|accept)\b/i.test(text)) {
      const exec = await this.executeTool("approve_request", {});
      if (exec.ok) {
        return {
          replyText:
            language === "en"
              ? `Approved: ${exec.action.summary}.`
              : `Valide : ${exec.action.summary}.`,
          speechText:
            language === "en"
              ? `Done, I approved the pending request.`
              : `C'est valide, j'ai approuve la demande en attente.`,
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? "There are no pending approval requests right now."
            : "Aucune demande d'approbation n'est en attente pour le moment.",
        speechText:
          language === "en"
            ? "No pending approvals right now."
            : "Aucune approbation en attente.",
        actions: [exec.action],
      };
    }

    if (/^(refuse|rejette|bloque|deny|reject)\b/i.test(text)) {
      const exec = await this.executeTool("deny_request", {});
      if (exec.ok) {
        return {
          replyText:
            language === "en"
              ? `Denied: ${exec.action.summary}.`
              : `Refuse : ${exec.action.summary}.`,
          speechText:
            language === "en"
              ? "Done, I denied the pending request."
              : "C'est fait, j'ai refuse la demande en attente.",
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? "There are no pending approval requests to deny."
            : "Aucune demande d'approbation a refuser.",
        speechText:
          language === "en" ? "No pending approvals to deny." : "Aucune approbation a refuser.",
        actions: [exec.action],
      };
    }

    // 2. Archive session
    const archiveMatch = text.match(
      /^(?:archive|archiver)\s+(?:la\s+session\s+|session\s+)?(.+)$/i,
    );
    if (archiveMatch) {
      const targetName = archiveMatch[1]!.trim();
      const exec = await this.executeTool("archive_session", { session: targetName });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      if (exec.ok) {
        return {
          replyText:
            language === "en"
              ? `Session archived: ${exec.action.summary}.`
              : `Session archivee : ${exec.action.summary}.`,
          speechText:
            language === "en"
              ? `Session archived.`
              : `La session est archivee.`,
          actions: [exec.action],
        };
      }
      if (exec.action.summary.startsWith("Blocked by owner rule:")) {
        return {
          replyText:
            language === "en"
              ? `Action blocked: ${exec.action.summary}.`
              : `Action bloquée : ${exec.action.summary}.`,
          speechText:
            language === "en"
              ? "This action is blocked by your rules."
              : "Cette action est bloquée par tes règles.",
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Could not find session "${targetName}" to archive.`
            : `Impossible de trouver la session "${targetName}" a archiver.`,
        speechText:
          language === "en"
            ? `I could not find that session.`
            : `Je n'ai pas trouve cette session.`,
        actions: [exec.action],
      };
    }

    // 3. Close session
    const closeMatch = text.match(
      /^(?:ferme|fermer|cloture|close|finish)\s+(?:la\s+session\s+|session\s+)?(.+)$/i,
    );
    if (closeMatch) {
      const targetName = closeMatch[1]!.trim();
      const exec = await this.executeTool("close_session", { session: targetName });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      if (exec.ok) {
        return {
          replyText:
            language === "en"
              ? `Session closed and removed from Slime: ${exec.action.summary}.`
              : `Session fermee et retiree du Slime : ${exec.action.summary}.`,
          speechText:
            language === "en" ? "Session closed." : "Session fermee.",
          actions: [exec.action],
        };
      }
      if (exec.action.summary.startsWith("Blocked by owner rule:")) {
        return {
          replyText:
            language === "en"
              ? `Action blocked: ${exec.action.summary}.`
              : `Action bloquée : ${exec.action.summary}.`,
          speechText:
            language === "en"
              ? "This action is blocked by your rules."
              : "Cette action est bloquée par tes règles.",
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Could not find session "${targetName}" to close.`
            : `Impossible de trouver la session "${targetName}" a fermer.`,
        speechText:
          language === "en" ? "I could not find that session." : "Je n'ai pas trouve cette session.",
        actions: [exec.action],
      };
    }

    // 4. Continue / resume / send order to existing session
    const continueMatch =
      text.match(
        /^(?:continue|reprends|reprendre|resume)\s+(?:la\s+session\s+|session\s+)?([^:\-]+?)\s*(?::|-|\bet\b|\band\b|\bpour\b|\bto\b)\s*(.+)$/i,
      ) ??
      text.match(/^(?:dis\s+a|dis\s+à|tell)\s+(?:la\s+session\s+|session\s+)?([^:\-]+?)\s+(?:de|to)\s+(.+)$/i);
    if (continueMatch) {
      const targetRef = continueMatch[1]!.trim();
      const order = continueMatch[2]!.trim();
      const exec = await this.executeTool("continue_session", {
        session: targetRef,
        prompt: order,
      });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      if (exec.ok) {
        return {
          replyText:
            language === "en"
              ? `Order dispatched to session "${targetRef}": ${order}`
              : `Ordre envoye a la session "${targetRef}" : ${order}`,
          speechText:
            language === "en"
              ? `Order sent to ${targetRef}.`
              : `Ordre transmis a ${targetRef}.`,
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Could not resume "${targetRef}": ${exec.action.summary}`
            : `Impossible de reprendre "${targetRef}" : ${exec.action.summary}`,
        speechText:
          language === "en"
            ? `I could not find session ${targetRef}.`
            : `Je n'ai pas trouve la session ${targetRef}.`,
        actions: [exec.action],
      };
    }

    // 5. Launch / Start a new session on a project
    const launchMatch =
      text.match(
        /^(?:lance|lancer|démarre|demarre|crée|cree|start|launch|run|create)\s+(?:une\s+session\s+|a\s+session\s+|an?\s+)?(?:(claude(?:\s+code)?|zcode|hermes|acp)\s+)?(?:session\s+)?(?:(?:sur|dans|on|in)\s+([^:\-]+?))?(?:\s*(?:pour|to|for|:|-)\s*(.+))?$/i,
      );
    if (
      launchMatch &&
      (/^(lance|lancer|démarre|demarre|crée|cree|start|launch|run|create)\b/i.test(text))
    ) {
      const rawAgent = launchMatch[1];
      const agentType: AgentType =
        (rawAgent ? extractAgentFromText(rawAgent) : null) ??
        extractAgentFromText(text) ??
        this.orchestrator.db.getSettings().defaultAgent;
      const projectCandidate = launchMatch[2]?.trim();
      const taskPrompt = launchMatch[3]?.trim() || "";

      const exec = await this.executeTool("create_session", {
        agentType,
        project: projectCandidate,
        prompt: taskPrompt || undefined,
      });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;

      if (exec.ok) {
        const created = exec.result as SessionRecord;
        return {
          replyText:
            language === "en"
              ? `Started ${created.agentType} session on ${created.projectName}${taskPrompt ? `: ${taskPrompt}` : ""}.`
              : `Session ${created.agentType} lancee sur ${created.projectName}${taskPrompt ? ` : ${taskPrompt}` : ""}.`,
          speechText:
            language === "en"
              ? `${created.agentType} launched on ${created.projectName}.`
              : `${created.agentType} lance sur ${created.projectName}.`,
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Failed to start session: ${exec.action.summary}`
            : `Echec du lancement de session : ${exec.action.summary}`,
        speechText:
          language === "en"
            ? "Could not launch the session."
            : "Impossible de lancer la session.",
        actions: [exec.action],
      };
    }

    // 5b. Project-scoped task/question ("Sur le projet ThinnyTT, qu'est-ce que tu peux améliorer", "Sur le projet TT")
    const projectOrderMatch = text.match(
      /^(?:sur|dans|pour|a\s+propos\s+du|à\s+propos\s+du|on|in|for|about)\s+(?:le\s+projet|the\s+project|projet|project)\s+(.+)$/i,
    );
    if (projectOrderMatch) {
      const rest = projectOrderMatch[1]!.trim();
      const tokens = rest.split(/\s+/);
      let matchedProject: ReturnType<ThinnyOrchestrator["db"]["findProjectByNameOrPath"]> = null;
      let taskPrompt = "";

      // Try 2-word then 1-word project prefix (e.g. "Thinny TT ..." or "dignité ..." or "TT ...")
      for (const take of [2, 1]) {
        if (tokens.length < take) continue;
        const candidate = tokens
          .slice(0, take)
          .join(" ")
          .replace(/[,:?!]+$/, "")
          .trim();
        const found = this.orchestrator.db.findProjectByNameOrPath(candidate);
        if (found) {
          matchedProject = found;
          taskPrompt = tokens
            .slice(take)
            .join(" ")
            .replace(/^[,:\-]+\s*/, "")
            .trim();
          break;
        }
      }

      if (matchedProject) {
        if (!taskPrompt) {
          return {
            replyText:
              language === "en"
                ? `Project ${matchedProject.name} selected (${matchedProject.path}). What task do you want to run on it?`
                : `Projet ${matchedProject.name} reconnu (${matchedProject.path}). Quelle tache ou question veux-tu lancer dessus ?`,
            speechText:
              language === "en"
                ? `Project ${matchedProject.name} selected. What should I do on it?`
                : `Projet ${matchedProject.name} reconnu. Que veux-tu faire dessus ?`,
            actions: [
              {
                tool: "select_project",
                ok: true,
                summary: matchedProject.name,
                projectId: matchedProject.id,
              },
            ],
          };
        }

        const agentType: AgentType =
          extractAgentFromText(taskPrompt) ??
          matchedProject.defaultAgent ??
          this.orchestrator.db.getSettings().defaultAgent;
        const exec = await this.executeTool("create_session", {
          agentType,
          project: matchedProject.name,
          prompt: taskPrompt,
        });
        const waiting = this.waitingConfirmationReply(exec, language);
        if (waiting) return waiting;
        if (exec.ok) {
          const created = exec.result as SessionRecord;
          return {
            replyText:
              language === "en"
                ? `Started ${created.agentType} on ${created.projectName}: ${taskPrompt}`
                : `Session ${created.agentType} lancee sur ${created.projectName} : ${taskPrompt}`,
            speechText:
              language === "en"
                ? `${created.agentType} started on ${created.projectName}.`
                : `${created.agentType} lance sur ${created.projectName}.`,
            actions: [exec.action],
          };
        }
        return {
          replyText:
            language === "en"
              ? `Failed to start session: ${exec.action.summary}`
              : `Echec du lancement de session : ${exec.action.summary}`,
          speechText:
            language === "en"
              ? "Could not launch the session."
              : "Impossible de lancer la session.",
          actions: [exec.action],
        };
      }
    }

    // 6. Git diff
    if (/\b(git\s+diff|diff)\b/i.test(lower)) {
      const refMatch = text.match(/\bdiff\s+(?:de|du|for|on|in)\s+(.+)$/i);
      const exec = await this.executeTool("get_git_diff", {
        project: refMatch?.[1]?.trim() ?? "",
      });
      const res = exec.result as { cwd: string; diff: string };
      const hasChanges = res.diff && res.diff !== "(no changes)";
      return {
        replyText: hasChanges
          ? `Git diff (${res.cwd}):\n\`\`\`diff\n${res.diff.slice(0, 2500)}\n\`\`\``
          : language === "en"
            ? `No uncommitted git changes in ${res.cwd}.`
            : `Aucune modification git non commitee dans ${res.cwd}.`,
        speechText: hasChanges
          ? language === "en"
            ? "There are uncommitted changes. Check the window for the full diff."
            : "Il y a des modifications en cours. Le diff complet est affiche dans la fenetre."
          : language === "en"
            ? "Working tree is clean."
            : "Le depot git est propre.",
        actions: [exec.action],
      };
    }

    // 7. Status / list sessions / list projects (only actual status/listing queries, never task orders)
    if (
      /^(?:quel(?:s|les)?\s+(?:sont\s+)?(?:les\s+)?(?:projets?|sessions?)|liste\s+(?:les\s+)?(?:projets?|sessions?)|montre\s+(?:les\s+)?(?:projets?|sessions?)|statut|status|qu['’]est-ce\s+qui\s+tourne|what\s+is\s+running|what['’]s\s+running|flotte|fleet|list\s+(?:all\s+)?(?:projects?|sessions?)|show\s+(?:all\s+)?(?:projects?|sessions?))\b/i.test(
        lower,
      ) ||
      /\b(statut|status|qu['’]est-ce\s+qui\s+tourne|what\s+is\s+running|what['’]s\s+running|sessions?\s+en\s+cours|active\s+sessions?)\b/i.test(
        lower,
      )
    ) {
      const sessions = this.orchestrator.listSessions({ activeOnly: true });
      const pendingApprovals = this.orchestrator.db.listApprovals("pending");
      const projects = this.orchestrator.db.listProjects();
      const running = sessions.filter((s) => s.status === "running");

      if (language === "en") {
        const lines = sessions
          .slice(0, 8)
          .map((s) => `- [${s.agentType}] ${s.title} (${s.projectName}): ${s.status}`);
        const replyText =
          sessions.length === 0
            ? `No open sessions right now. ${projects.length} project(s) registered.`
            : `${sessions.length} open session(s), ${running.length} running, ${pendingApprovals.length} approval(s) waiting:\n${lines.join("\n")}`;
        const speechText =
          sessions.length === 0
            ? "No active sessions right now. Everything is quiet."
            : `${sessions.length} open sessions, ${running.length} currently running, and ${pendingApprovals.length} pending approvals.`;
        return {
          replyText,
          speechText,
          actions: [{ tool: "list_sessions", ok: true, summary: `${sessions.length} active` }],
        };
      }

      const lines = sessions
        .slice(0, 8)
        .map((s) => `- [${s.agentType}] ${s.title} (${s.projectName}) : ${s.status}`);
      const replyText =
        sessions.length === 0
          ? `Aucune session ouverte actuellement. ${projects.length} projet(s) enregistre(s).`
          : `${sessions.length} session(s) ouverte(s), ${running.length} en cours, ${pendingApprovals.length} approbation(s) en attente :\n${lines.join("\n")}`;
      const speechText =
        sessions.length === 0
          ? "Aucune session active en ce moment. Tout est calme."
          : `${sessions.length} sessions ouvertes, ${running.length} en cours et ${pendingApprovals.length} approbations en attente.`;
      return {
        replyText,
        speechText,
        actions: [{ tool: "list_sessions", ok: true, summary: `${sessions.length} active` }],
      };
    }

    // 7a. Direct live weather lookup (FR/EN, fast Open-Meteo HTTPS, zero agent spawn)
    const weatherMatch =
      text.match(/(?:m[ée]t[ée]o|temps(?:\s+qu['’]il\s+fait|\s+fait-il)?)\s+(?:a|à|de|du|pour|sur|en|dans)?\s*([a-zA-ZÀ-ÿ0-9\s\-']+)/i) ??
      text.match(/(?:weather)\s+(?:in|at|for)\s+([a-zA-ZÀ-ÿ0-9\s\-']+)/i);
    if (weatherMatch && /\b(m[ée]t[ée]o|weather|temps)\b/i.test(lower)) {
      const rawCity = weatherMatch[1]!
        .replace(/\b(aujourd['’]hui|demain|maintenant|ce\s+matin|ce\s+soir|actuellement|today|tomorrow|now|s['’]il\s+te\s+pla[îi]t|please)\b/gi, "")
        .trim();
      const city = rawCity || "Paris";
      const exec = await this.executeTool("get_weather", { city, language });
      if (exec.ok) {
        const w = exec.result as { replyText: string; speechText: string };
        return {
          replyText: w.replyText,
          speechText: w.speechText,
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Could not fetch weather for "${city}": ${exec.action.summary}`
            : `Impossible de recuperer la meteo pour "${city}" : ${exec.action.summary}`,
        speechText:
          language === "en"
            ? `Could not fetch the weather for ${city}.`
            : `Impossible de recuperer la meteo pour ${city}.`,
        actions: [exec.action],
      };
    }

    // 7b. Computer Use deterministic voice/text orders (FR/EN)
    const openUrlMatch = text.match(
      /^(?:va\s+sur|aller\s+sur|navigue\s+sur|ouvre|ouvrir|go\s+to|open|browse)\s+(https?:\/\/\S+|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)(?:\s+(?:dans|in)\s+(.+))?$/i,
    );
    if (openUrlMatch) {
      const targetUrl = openUrlMatch[1]!.trim();
      const targetBrowser = openUrlMatch[2]?.trim() || "Google Chrome";
      const exec = await this.executeTool("computer_open_url", {
        url: targetUrl,
        app: targetBrowser,
      });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      return {
        replyText: exec.ok
          ? language === "en"
            ? `Opened ${targetUrl} in ${targetBrowser}.`
            : `Navigation lancee vers ${targetUrl} dans ${targetBrowser}.`
          : exec.action.summary,
        speechText: exec.ok
          ? language === "en"
            ? `Opening ${targetUrl}.`
            : `Ouverture de ${targetUrl}.`
          : exec.action.summary,
        actions: [exec.action],
      };
    }

    const googleSearchMatch = text.match(
      /^(?:recherche|cherche|search)\s+(.+?)\s+(?:sur\s+google|on\s+google)$/i,
    );
    if (googleSearchMatch) {
      const q = googleSearchMatch[1]!.trim();
      const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
      const exec = await this.executeTool("computer_open_url", {
        url: searchUrl,
        app: "Google Chrome",
      });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      return {
        replyText: exec.ok
          ? language === "en"
            ? `Searching Google for "${q}" in Chrome.`
            : `Recherche Google lancee pour "${q}" dans Chrome.`
          : exec.action.summary,
        speechText: exec.ok
          ? language === "en"
            ? `Searching for ${q}.`
            : `Recherche de ${q}.`
          : exec.action.summary,
        actions: [exec.action],
      };
    }

    const openAppMatch = text.match(
      /^(?:ouvre|ouvrir|lance\s+l'app|open\s+app|open\s+application|switch\s+to)\s+(.+)$/i,
    );
    if (openAppMatch) {
      const appName = openAppMatch[1]!.trim();
      const exec = await this.executeTool("computer_open_app", { app: appName });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      if (exec.ok) {
        return {
          replyText:
            language === "en" ? `Opened ${appName}.` : `Application ${appName} ouverte.`,
          speechText:
            language === "en" ? `${appName} opened.` : `${appName} ouvert.`,
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Computer Use could not open "${appName}": ${exec.action.summary}`
            : `Computer Use n'a pas pu ouvrir "${appName}" : ${exec.action.summary}`,
        speechText:
          language === "en"
            ? `Could not open ${appName}.`
            : `Impossible d'ouvrir ${appName}.`,
        actions: [exec.action],
      };
    }

    if (
      /^(?:capture\s+(?:l['’]ecran|l['’]écran|ecran|écran)|prends?\s+une\s+capture|screenshot|take\s+a?\s*screenshot)\b/i.test(
        text,
      )
    ) {
      const exec = await this.executeTool("computer_screenshot", {});
      if (exec.ok) {
        const payload = exec.result as { path?: string; width?: number; height?: number };
        return {
          replyText:
            language === "en"
              ? `Screenshot saved to ${payload.path ?? "disk"} (${payload.width ?? 0}x${payload.height ?? 0}).`
              : `Capture enregistree dans ${payload.path ?? "le disque"} (${payload.width ?? 0}x${payload.height ?? 0}).`,
          speechText:
            language === "en" ? "Screenshot captured." : "Capture d'ecran prise.",
          actions: [exec.action],
        };
      }
      return {
        replyText:
          language === "en"
            ? `Screenshot failed: ${exec.action.summary}`
            : `Echec de la capture : ${exec.action.summary}`,
        speechText:
          language === "en" ? "Screenshot failed." : "Echec de la capture d'ecran.",
        actions: [exec.action],
      };
    }

    if (
      /^(?:quelles?\s+apps?|liste\s+(?:les\s+)?apps?|applications?\s+ouvertes?|list\s+(?:open\s+)?apps?)\b/i.test(
        text,
      )
    ) {
      const exec = await this.executeTool("computer_list_apps", {});
      if (exec.ok) {
        const apps = ((exec.result as { apps?: Array<{ name: string; active?: boolean }> }).apps ?? []).slice(0, 12);
        const names = apps.map((a) => `${a.name}${a.active ? " *" : ""}`).join(", ");
        return {
          replyText:
            language === "en"
              ? `Open apps (${apps.length}): ${names || "none"}`
              : `Applications ouvertes (${apps.length}) : ${names || "aucune"}`,
          speechText:
            language === "en"
              ? `${apps.length} open applications.`
              : `${apps.length} applications ouvertes.`,
          actions: [exec.action],
        };
      }
      return {
        replyText: exec.action.summary,
        speechText: exec.action.summary,
        actions: [exec.action],
      };
    }

    const clickMatch = text.match(/^(?:clique|click)\s+(?:a|à|at|sur)?\s*(\d+)\s*[,x\s]\s*(\d+)$/i);
    if (clickMatch) {
      const x = Number(clickMatch[1]);
      const y = Number(clickMatch[2]);
      const exec = await this.executeTool("computer_click", { x, y });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      return {
        replyText: exec.ok
          ? language === "en"
            ? `Clicked at (${x}, ${y}).`
            : `Clic effectue en (${x}, ${y}).`
          : exec.action.summary,
        speechText: exec.ok
          ? language === "en"
            ? "Click done."
            : "Clic effectue."
          : exec.action.summary,
        actions: [exec.action],
      };
    }

    const clickElemMatch = text.match(/^(?:clique\s+sur|click\s+on|click)\s+["«]?(.+?)["»]?$/i);
    if (clickElemMatch) {
      const query = clickElemMatch[1]!.trim();
      const exec = await this.executeTool("computer_click_element", { query });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      return {
        replyText: exec.ok
          ? language === "en"
            ? `Clicked "${query}".`
            : `Clic effectue sur "${query}".`
          : exec.action.summary,
        speechText: exec.ok
          ? language === "en"
            ? `Clicked ${query}.`
            : `Clic sur ${query}.`
          : exec.action.summary,
        actions: [exec.action],
      };
    }

    const typeMatch = text.match(/^(?:tape|saisis|ecris|écris|type)\s+(.+)$/i);
    if (typeMatch) {
      const payloadText = typeMatch[1]!.trim();
      const exec = await this.executeTool("computer_type", { text: payloadText });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      return {
        replyText: exec.ok
          ? language === "en"
            ? `Typed text.`
            : `Texte saisi.`
          : exec.action.summary,
        speechText: exec.ok
          ? language === "en"
            ? "Text typed."
            : "Texte saisi."
          : exec.action.summary,
        actions: [exec.action],
      };
    }

    const keyMatch = text.match(/^(?:raccourci|touche|appuie\s+sur|press\s+key|hotkey)\s+(.+)$/i);
    if (keyMatch) {
      const combo = keyMatch[1]!.trim();
      const exec = await this.executeTool("computer_key", { combo });
      const waiting = this.waitingConfirmationReply(exec, language);
      if (waiting) return waiting;
      return {
        replyText: exec.ok
          ? language === "en"
            ? `Pressed ${combo}.`
            : `Raccourci ${combo} envoye.`
          : exec.action.summary,
        speechText: exec.ok
          ? language === "en"
            ? `Key ${combo} pressed.`
            : `Touche ${combo} envoyee.`
          : exec.action.summary,
        actions: [exec.action],
      };
    }

    // 8. Fallback: with no model to ask (no key given, or the router chosen on purpose), a text that
    // looks like a concrete multi-word task is proposed as a single-step mission, and starts only
    // on a yes from the user. A model that failed is not "no model to ask": nobody understood the
    // sentence, so nothing is proposed on it.
    const settings = this.orchestrator.db.getSettings();
    if (
      this.llmOutcome !== "error" &&
      settings.assistantAutonomousEnabled &&
      text.split(/\s+/).length >= 5 &&
      this.orchestrator.db.listProjects().length > 0
    ) {
      this.propose({
        kind: "mission",
        goal: text,
        language,
        what: `start a mission for: ${text}`,
        title: text,
      });
      const asked =
        language === "en"
          ? `I can start a mission to handle this: ${text}. Say "yes" to confirm.`
          : `Je peux lancer une mission pour : ${text}. Dis « oui » pour confirmer.`;
      return {
        replyText: asked,
        speechText: asked,
        actions: [{ tool: "propose_mission", ok: true, summary: "Mission proposed, waiting for a yes" }],
        missionId: null,
      };
    }

    return this.unansweredReply(language);
  }

  // Nothing recognised the order and no model answered. The reply says which one is missing: a
  // question asked in conversation must not be answered by the menu of commands as if it worked.
  private unansweredReply(language: ResolvedLanguage): {
    replyText: string;
    speechText: string;
    actions: AssistantActionResult[];
  } {
    const commands =
      language === "en"
        ? '"Status", "Start Claude on <project> to <task>", "Resume <session> and <order>", "Approve", or "Autonomous mission: <goal>".'
        : '"Statut", "Lance Claude Code sur <projet> pour <tache>", "Continue la session <nom> : <ordre>", "Valide", ou "Mission autonome : <objectif>".';
    if (this.llmOutcome === "no-key") {
      return {
        replyText:
          language === "en"
            ? `I cannot chat: no model is configured. Add an API key in the settings (assistant provider). Without one, I only handle commands: ${commands}`
            : `Je ne peux pas discuter : aucun modèle n'est configuré. Ajoute une clé API dans les réglages (fournisseur de l'assistant). Sans clé, je ne traite que des commandes : ${commands}`,
        speechText:
          language === "en"
            ? "I have no model to chat with. Add an API key in the settings."
            : "Je n'ai pas de modèle pour discuter. Ajoute une clé API dans les réglages.",
        actions: [],
      };
    }
    if (this.llmOutcome === "error") {
      const advice = modelFailureAdvice(this.llmError, language);
      return {
        replyText:
          language === "en"
            ? `The model did not answer (${this.llmError}). ${advice} I still handle commands: ${commands}`
            : `Le modèle n'a pas répondu (${this.llmError}). ${advice} Je traite encore les commandes : ${commands}`,
        speechText:
          language === "en" ? `The model did not answer. ${advice}` : `Le modèle n'a pas répondu. ${advice}`,
        actions: [],
      };
    }
    return {
      replyText:
        language === "en"
          ? "I am ready. Try: \"Status\", \"Start Claude on <project> to <task>\", \"Resume <session> and <order>\", \"Approve\", or \"Autonomous mission: <goal>\"."
          : "Je suis pret. Essaie : \"Statut\", \"Lance Claude Code sur <projet> pour <tache>\", \"Continue la session <nom> : <ordre>\", \"Valide\", ou \"Mission autonome : <objectif>\".",
      speechText:
        language === "en"
          ? "I am ready. Tell me which project or agent to run."
          : "Je suis pret. Dis-moi quel projet ou quel agent lancer.",
      actions: [],
    };
  }

  // Optional Cloud LLM Tool-Calling Backend (reads secrets from process.env only)

  private async tryCloudLlm(
    userText: string,
    language: ResolvedLanguage,
    history: readonly ChatTurn[],
    remember: boolean,
    stream = false,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] } | null> {
    const settings = this.orchestrator.db.getSettings();
    this.llmOutcome = "ok";
    this.llmError = "";
    if (settings.assistantProvider === "deterministic") {
      this.llmOutcome = "off";
      return null;
    }

    if (settings.assistantProvider === "local-cli") {
      try {
        const reply = await this.runLocalCliSupervisor(userText, language);
        if (!reply) {
          this.llmOutcome = "error";
          this.llmError = language === "en" ? "the local agent answered nothing" : "l'agent local n'a rien répondu";
        }
        return reply;
      } catch (error) {
        this.noteModelError(error);
        return null;
      }
    }

    const route = this.chatRoute(settings);
    // The lanes BYOK, read for this turn: a key saved a moment ago is picked up at once.
    const byokPlan = await this.byokPlan(settings, route?.providerId ?? null);
    if (!route && !byokPlan) {
      this.llmOutcome = "no-key";
      return null;
    }
    // Which lane the order takes: the light model for what the words say is simple, the model of
    // the settings for what asks to reason.
    const { fastModel, deepModel } = byokPlan
      ? {
          fastModel: byokPlan.flash[0]?.model ?? "",
          deepModel: byokPlan.deep[0]?.model ?? "",
        }
      : resolveModels({ providerId: route!.providerId, model: route!.model });
    const decision = await resolveReplyPath(userText, this.classifyFallback(fastModel));
    const startedAt = this.now();
    let firstTokenMs: number | null = null;
    const onDelta: ReplyDeltaSink | undefined = stream
      ? (delta, reset) => {
          if (firstTokenMs === null) firstTokenMs = this.now() - startedAt;
          this.orchestrator.emit({ type: "assistant.reply_delta", payload: { delta, language, reset } });
        }
      : undefined;
    // What the assistant keeps about the user goes into the prompt, as notes.
    const facts = remember
      ? this.orchestrator.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS).map((fact) => fact.text)
      : [];

    if (byokPlan) {
      const lane = decision.path === "fast" ? byokPlan.flash : byokPlan.deep;
      const reply = await this.runByokLane(userText, language, lane, decision, history, facts, onDelta, startedAt);
      if (reply) return reply;
      return null;
    }

    const model = decision.path === "fast" ? fastModel : deepModel;
    try {
      const reply =
        route!.style === "anthropic"
          ? await this.runAnthropicToolLoop(userText, language, route!.key, model, history, facts, onDelta)
          : await this.runOpenAiToolLoop(
              userText,
              language,
              route!.key,
              model,
              route!.providerId,
              history,
              facts,
              onDelta,
              // The light lane is for what the words say is simple: it answers without reasoning.
              decision.path !== "fast",
            );
      this.logRoute(decision, model, startedAt, firstTokenMs, "ok", route!.providerId);
      return reply;
    } catch (error) {
      this.logRoute(
        decision,
        model,
        startedAt,
        firstTokenMs,
        `error: ${String(error instanceof Error ? error.message : error).slice(0, 80)}`,
        route!.providerId,
      );
      return null;
    }
  }

  /**
   * The short classification call the heuristics may fall back on: one word from the light
   * model, within a tight timeout. Off unless the environment asks for it, or when no model of
   * the fast lane is known.
   */
  private classifyFallback(fastModel: string): LlmClassifyFallback | undefined {
    if (process.env.THINNY_ROUTE_LLM_FALLBACK !== "1") return undefined;
    if (!fastModel.trim()) return undefined;
    return {
      enabled: true,
      ask: (system, user, maxTokens) => this.askModel(system, user, maxTokens, fastModel),
    };
  }

  /** The two lanes BYOK of a turn, or null when the settings leave them off or no provider answers. */
  private byokPlan(settings: ThinnySettings, chatProviderId: string | null): Promise<ByokPlan | null> {
    return buildByokPlan(settings, this.byokKeys, process.env, chatProviderId);
  }

  /**
   * A turn on its lane BYOK: the provider the settings chose first, then the others that have a
   * key. A provider whose key is refused, or whose API fails, hands the turn to the next, and
   * what it had begun to say is taken back before the next one starts. Null when none answered.
   */
  private async runByokLane(
    userText: string,
    language: ResolvedLanguage,
    lane: readonly ByokRouteCandidate[],
    decision: RouteDecision,
    history: readonly ChatTurn[],
    facts: readonly string[],
    onDelta?: ReplyDeltaSink,
    startedAt: number = this.now(),
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] } | null> {
    for (let index = 0; index < lane.length; index++) {
      const candidate = lane[index]!;
      const next = lane[index + 1];
      let firstTokenMs: number | null = null;
      const sink: ReplyDeltaSink | undefined = onDelta
        ? (delta, reset) => {
            if (firstTokenMs === null && delta) firstTokenMs = this.now() - startedAt;
            onDelta(delta, reset);
          }
        : undefined;
      try {
        const reply = await this.runByokToolLoop(userText, language, candidate, history, facts, sink);
        this.logRoute(decision, candidate.model, startedAt, firstTokenMs, "ok", candidate.providerId);
        return reply;
      } catch (error) {
        this.noteModelError(error);
        const reason = String(error instanceof Error ? error.message : error).slice(0, 80);
        this.logRoute(
          decision,
          candidate.model,
          startedAt,
          firstTokenMs,
          `error: ${reason}${next ? ` fallback: ${next.providerId}` : ""}`,
          candidate.providerId,
        );
        onDelta?.("", true);
      }
    }
    return null;
  }

  /**
   * The tool loop of a lane BYOK: the same conversation the two older loops carry, written in the
   * dialect of the provider the client speaks, with the pieces of the answer leaving as they come.
   */
  private async runByokToolLoop(
    userText: string,
    language: ResolvedLanguage,
    candidate: ByokRouteCandidate,
    history: readonly ChatTurn[],
    facts: readonly string[],
    onDelta?: ReplyDeltaSink,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    const client = createLlmClient({
      providerId: candidate.providerId,
      apiKey: candidate.key,
      baseUrl: candidate.baseUrl,
    });
    // From here on, a failure is the model's: it is said so unless a reply comes back.
    this.noteModelError(new Error(language === "en" ? "no detail" : "sans détail"));
    const actions: AssistantActionResult[] = [];
    // The earlier exchanges, then the message being answered.
    const messages: LlmChatMessage[] = [
      { role: "system", content: this.buildSystemPrompt(language, facts) },
      ...history.map((turn) => ({ role: turn.role, content: turn.content }) as LlmChatMessage),
      { role: "user", content: userText },
    ];
    const tools: LlmToolSpec[] = this.getToolSchemas().map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
    }));

    for (let turn = 0; turn < 10; turn++) {
      const reply = await client.chat({
        model: candidate.model,
        messages,
        tools,
        maxTokens: CHAT_TURN_MAX_TOKENS,
        stream: true,
        onDelta,
      });
      if (reply.toolCalls.length === 0) {
        return this.completeByokAnswer(client, candidate.model, messages, reply.content, actions, language, onDelta);
      }
      // What the model said before calling its tools is not the reply: the stream starts over.
      if (reply.content.trim()) onDelta?.("", true);
      messages.push({ role: "assistant", content: reply.content, toolCalls: reply.toolCalls });
      for (const call of reply.toolCalls) {
        const parsedArgs = readToolArguments(call.function.arguments);
        if (!parsedArgs) {
          // A call whose arguments stopped on the budget would run on nothing: the model is told why.
          const cut = cutArgumentsError();
          actions.push({ tool: call.function.name, ok: false, summary: cut.summary });
          messages.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.function.name,
            content: JSON.stringify({ error: cut.error }),
          });
          continue;
        }
        const exec = await this.executeTool(call.function.name, parsedArgs);
        actions.push(exec.action);
        messages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.function.name,
          content: JSON.stringify(exec.result),
        });
      }
    }

    return this.closeByokTurn(client, candidate.model, messages, actions, language, onDelta);
  }

  /** One ask on a lane BYOK that leaves the tools out: the text of the answer, or null. */
  private async askByokAnswer(
    client: ReturnType<typeof createLlmClient>,
    model: string,
    messages: LlmChatMessage[],
    onDelta?: ReplyDeltaSink,
  ): Promise<string | null> {
    try {
      const reply = await client.chat({ model, messages, maxTokens: CHAT_TURN_MAX_TOKENS, stream: true, onDelta });
      return reply.content.trim() || null;
    } catch {
      return null;
    }
  }

  /**
   * The answer of a turn a lane BYOK ended without a tool. An empty one is asked for again;
   * one that is still empty is replaced by what the daemon knows of the turn (before 2026-12-18
   * it was given as "OK").
   */
  private async completeByokAnswer(
    client: ReturnType<typeof createLlmClient>,
    model: string,
    messages: LlmChatMessage[],
    content: string,
    actions: AssistantActionResult[],
    language: ResolvedLanguage,
    onDelta?: ReplyDeltaSink,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    const whole = content.trim();
    if (whole) return { replyText: whole, speechText: toSpeechText(whole), actions };
    const again = await this.askByokAnswer(client, model, messages, onDelta);
    if (again) return { replyText: again, speechText: toSpeechText(again), actions };
    return { ...closingReport(actions, language, "model-silent"), actions };
  }

  /**
   * The turns of tools ran out on a lane BYOK: one ask without tools, then what the daemon knows
   * of the turn (before 2026-12-18 the reply was "Actions executed." whatever had been done).
   */
  private async closeByokTurn(
    client: ReturnType<typeof createLlmClient>,
    model: string,
    messages: LlmChatMessage[],
    actions: AssistantActionResult[],
    language: ResolvedLanguage,
    onDelta?: ReplyDeltaSink,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    const answer = await this.askByokAnswer(
      client,
      model,
      [...messages, { role: "user", content: closingInstruction() }],
      onDelta,
    );
    if (answer) return { replyText: answer, speechText: toSpeechText(answer), actions };
    return { ...closingReport(actions, language, "turns-over"), actions };
  }

  /** One line per turn: what the order was read as, which model answered it, and what it cost. */
  private logRoute(
    decision: RouteDecision,
    model: string,
    startedAt: number,
    firstTokenMs: number | null,
    outcome: string,
    provider?: string,
  ): void {
    const first = firstTokenMs === null ? "-" : String(Math.round(firstTokenMs));
    const who = provider ? ` provider=${provider}` : "";
    console.log(
      `[model-router] intent=${decision.intent} path=${decision.path} via=${decision.via} model=${model}${who}` +
        ` classifyMs=${Math.round(decision.classifyMs)} firstTokenMs=${first} totalMs=${Math.round(
          this.now() - startedAt,
        )} ${outcome}`,
    );
  }

  /**
   * The provider, the key and the model the chat of the assistant goes to: what the built-in
   * agent runs on when its settings name no model. Null when none is configured.
   */
  public async chatModelRoute(): Promise<AgentModelRoute | null> {
    const settings = this.orchestrator.db.getSettings();
    const route = this.chatRoute(settings);
    const plan = await this.byokPlan(settings, route?.providerId ?? null);
    const candidate = plan?.deep[0];
    if (candidate) {
      return {
        providerId: candidate.providerId,
        apiKey: candidate.key,
        ...(candidate.baseUrl ? { baseUrl: candidate.baseUrl } : {}),
        model: candidate.model,
        label: `${candidate.providerId} / ${candidate.model}`,
      };
    }
    if (!route) return null;
    return {
      providerId: route.providerId,
      apiKey: route.key,
      model: route.model,
      label: `${route.providerId} / ${route.model}`,
    };
  }

  /**
   * The model the assistant talks to, given the provider of the settings and the keys of the
   * environment. The first route that applies is the one.
   *
   * The outbound request host is NEVER derived from user input. `assistantProvider` and
   * `assistantBaseUrl` are only used as lookup keys into the static LLM_PROVIDERS table,
   * and the exact HTTPS endpoint is rebuilt from trusted constants.
   */
  private chatRoute(settings: ThinnySettings): ChatRoute | null {
    // Keys come from the environment: a variable set at launch, or the one the daemon fills
    // from the Keychain, where the settings keep the key of the assistant.
    const assistantKey = process.env.THINNY_ASSISTANT_KEY?.trim() || "";
    const envAnthropic = process.env.ANTHROPIC_API_KEY?.trim() || "";
    const envOpenai = process.env.OPENAI_API_KEY?.trim() || "";
    // The key saved in the app serves the provider chosen in the settings, nowhere else.
    const anthropicKey = envAnthropic || (settings.assistantProvider === "anthropic" ? assistantKey : "");
    const openaiKey = settings.assistantProvider === "openai" ? envOpenai || assistantKey : "";
    const compatKey =
      process.env.THINNY_LLM_API_KEY?.trim() ||
      process.env.ZAI_API_KEY?.trim() ||
      process.env.OPENROUTER_API_KEY?.trim() ||
      assistantKey ||
      envOpenai;
    const compatProviderId = this.pickCompatProviderId(settings);

    if (
      settings.assistantProvider === "openai-compatible" &&
      compatProviderId !== null &&
      compatKey.length > 0
    ) {
      return {
        style: "openai",
        key: compatKey,
        model: settings.assistantModel?.trim() || "glm-5.4",
        providerId: compatProviderId,
      };
    }

    if (
      (settings.assistantProvider === "anthropic" || settings.assistantProvider === "auto") &&
      anthropicKey.length > 0
    ) {
      return { style: "anthropic", key: anthropicKey, model: settings.assistantModel, providerId: "anthropic" };
    }

    if (
      (settings.assistantProvider === "openai" || settings.assistantProvider === "auto") &&
      (openaiKey.length > 0 || compatKey.length > 0)
    ) {
      return {
        style: "openai",
        key: openaiKey || compatKey,
        model: settings.assistantModel?.trim() || "gpt-5.4-mini",
        providerId:
          settings.assistantProvider === "auto" && compatProviderId ? compatProviderId : "openai",
      };
    }

    return null;
  }

  // The reason the model gave, kept short. The requests of this file never put a key in an error.
  private noteModelError(error: unknown) {
    this.llmOutcome = "error";
    this.llmError = String(error instanceof Error ? error.message : error).slice(0, 120);
  }

  /**
   * Maps the stored base URL to a provider id from the static LLM_PROVIDERS table.
   * Returns null for anything that is not an exact, pre-approved provider host,
   * so the URL can never steer the request host.
   */
  private pickCompatProviderId(settings: ThinnySettings): keyof typeof LLM_PROVIDERS | null {
    const raw = (settings.assistantBaseUrl || process.env.THINNY_LLM_BASE_URL || "").trim();
    // Without a URL, the origin of the key says the provider (OpenAI for a key of no known one).
    if (!raw) return defaultProviderForCompatKey(compatKeyOrigin(process.env));
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:") return null;
    const origin = `https://${parsed.host.toLowerCase()}`;
    const path = parsed.pathname.replace(/\/+$/, "");
    for (const provider of Object.values(LLM_PROVIDERS)) {
      const providerOrigin = `https://${provider.host}`;
      if (origin !== providerOrigin) continue;
      const providerBase = provider.path.replace(/\/chat\/completions$/, "");
      if (path === providerBase || path === "" || providerBase.startsWith(path)) {
        return provider.id as keyof typeof LLM_PROVIDERS;
      }
    }
    return null;
  }

  private async runLocalCliSupervisor(
    userText: string,
    language: ResolvedLanguage,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] } | null> {
    const settings = this.orchestrator.db.getSettings();
    const modelChoice = settings.assistantModel.trim().toLowerCase();
    const chosenAgent: AgentType =
      modelChoice === "claude" || modelChoice === "zcode" || modelChoice === "hermes"
        ? modelChoice
        : settings.defaultAgent === "acp"
          ? "claude"
          : settings.defaultAgent;

    const projects = this.orchestrator.db.listProjects().map((p) => p.name).slice(0, 12);
    const sessions = this.orchestrator
      .listSessions({ activeOnly: true })
      .map((s) => `${s.id}:${s.title}(${s.agentType},${s.status})`)
      .slice(0, 10);
    const toolsList = this.getToolSchemas().map((t) => t.name).join(", ");
    const langName = language === "en" ? "English" : "French";

    const supervisorPrompt = [
      `You are ${this.assistantName()}, the ThinnyTT orchestrator. Reply strictly in ${langName} with a single JSON object and nothing else:`,
      `{"reply":"concise spoken response","tool":null,"args":{}}`,
      `If an action is requested, set "tool" to one of [${toolsList}] and fill "args".`,
      `Known projects: ${projects.join(", ") || "none"}.`,
      `Open sessions: ${sessions.join("; ") || "none"}.`,
      `User order: ${userText}`,
    ].join("\n");

    const { session, turnPromise } = await this.orchestrator.createSession({
      agentType: chosenAgent,
      cwd: this.orchestrator.db.listProjects()[0]?.path ?? process.cwd(),
      title: `${this.assistantName()} CLI: ${truncateSummary(userText, 40)}`,
      prompt: supervisorPrompt,
    });
    if (!turnPromise) return null;
    const res = await turnPromise;
    await this.orchestrator.closeSession(session.id);
    if (!res.ok || !res.outputText.trim()) return null;

    const jsonMatch = res.outputText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      const plain = res.outputText.trim();
      return { replyText: plain, speechText: toSpeechText(plain), actions: [] };
    }
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        reply?: string;
        tool?: string | null;
        args?: Record<string, unknown>;
      };
      const actions: AssistantActionResult[] = [];
      if (typeof parsed.tool === "string" && parsed.tool.trim()) {
        const exec = await this.executeTool(parsed.tool.trim(), parsed.args ?? {});
        actions.push(exec.action);
      }
      const replyText = (parsed.reply ?? "").trim() || actions[0]?.summary || "OK";
      return { replyText, speechText: toSpeechText(replyText), actions };
    } catch {
      const plain = res.outputText.trim();
      return { replyText: plain, speechText: toSpeechText(plain), actions: [] };
    }
  }

  private getToolSchemas(): Array<{
    name: string;
    description: string;
    input_schema: Record<string, unknown>;
  }> {
    return [
      ...ASSISTANT_AUTHOR_SCHEMAS,
      ...AUTOMATION_SCHEMAS,
      {
        name: "list_projects",
        description: "List all registered local projects.",
        input_schema: { type: "object", properties: {} },
      },
      {
        name: "list_sessions",
        description: "List agent sessions.",
        input_schema: {
          type: "object",
          properties: { activeOnly: { type: "boolean" } },
        },
      },
      {
        name: "delegate",
        description: "Start a coding agent session briefed with a saved subagent definition. If the name is unknown, the result lists available definitions.",
        input_schema: {
          type: "object",
          properties: {
            name: { type: "string" },
            task: { type: "string" },
            project: { type: "string" },
            // The agents a delegation may take: the same walk the validation at run time reads
            // (the agents the daemon holds, less the read-only ones). Never a list written here.
            agentType: { type: "string", enum: this.orchestrator.agentTypes().filter((type) => !isReadOnlyAgent(type)) },
          },
          required: ["name", "task"],
        },
      },
      {
        name: "search_skills",
        description: "Search a skill on skills.sh for what the user needs.",
        input_schema: {
          type: "object",
          properties: { query: { type: "string", description: "What the skill should do." } },
          required: ["query"],
        },
      },
      {
        name: "read_skill",
        description: "Download a skill or a plugin of the marketplace into a temporary folder and state what its files say. Nothing is installed.",
        input_schema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["skill", "plugin"] },
            source: { type: "string", description: "owner/repo the files come from." },
            name: { type: "string" },
            marketplace: { type: "string" },
            commit: { type: "string" },
            pathInRepo: { type: "string", description: "The folder of the repository, when known." },
          },
          required: ["kind", "source", "name"],
        },
      },
      {
        name: "install_skill",
        description: "Propose to install a skill or a plugin of the marketplace: it writes on the machine, the user agrees first.",
        input_schema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["skill", "plugin"] },
            source: { type: "string" },
            name: { type: "string" },
            marketplace: { type: "string" },
            commit: { type: "string" },
            pathInRepo: { type: "string" },
            targets: { type: "array", items: { type: "string", enum: ["claude", "zcode", "hermes"] } },
          },
          required: ["kind", "source", "name"],
        },
      },
      {
        name: "create_session",
        description: "Start a new coding agent session on a project.",
        input_schema: {
          type: "object",
          properties: {
            agentType: { type: "string", enum: ["thinny", "claude", "zcode", "hermes", "acp"] },
            project: { type: "string" },
            prompt: { type: "string" },
          },
        },
      },
      {
        name: "continue_session",
        description: "Send a follow-up order to an existing session.",
        input_schema: {
          type: "object",
          properties: {
            session: { type: "string" },
            prompt: { type: "string" },
          },
          required: ["session", "prompt"],
        },
      },
      {
        name: "approve_request",
        description: "Approve a pending agent permission request.",
        input_schema: {
          type: "object",
          properties: { approvalId: { type: "string" } },
        },
      },
      {
        name: "deny_request",
        description: "Deny a pending agent permission request.",
        input_schema: {
          type: "object",
          properties: { approvalId: { type: "string" } },
        },
      },
      {
        name: "close_session",
        description: "Close an open session without archiving it.",
        input_schema: {
          type: "object",
          properties: { session: { type: "string" } },
          required: ["session"],
        },
      },
      {
        name: "archive_session",
        description: "Archive a session.",
        input_schema: {
          type: "object",
          properties: { session: { type: "string" } },
          required: ["session"],
        },
      },
      {
        name: "get_git_diff",
        description: "Inspect git diff for a project or session.",
        input_schema: {
          type: "object",
          properties: { project: { type: "string" } },
        },
      },
      {
        name: "get_weather",
        description: "Fetch current live weather for a city (temperature, feels like, wind, min/max).",
        input_schema: {
          type: "object",
          properties: {
            city: { type: "string" },
            language: { type: "string", enum: ["fr", "en"] },
          },
          required: ["city"],
        },
      },
      {
        name: "list_schedules",
        description: "List the scheduled tasks: id, title, what each one does, when it runs and whether it is active.",
        input_schema: { type: "object", properties: {} },
      },
      {
        name: "list_actions",
        description: "List the actions of a project: id, title, status (todo, doing, review, done), stage, branch and session.",
        input_schema: {
          type: "object",
          properties: { project: { type: "string", description: "Name or id of the project" } },
          required: ["project"],
        },
      },
      {
        name: "create_action",
        description: "Create an action to do later in a project. Nothing is launched: the owner launches it from the board.",
        input_schema: {
          type: "object",
          properties: {
            project: { type: "string", description: "Name or id of the project" },
            title: { type: "string" },
            details: { type: "string" },
            stage: { type: "string", enum: ["plan", "implementation", "tests", "review", "docs"] },
            branch: { type: "string" },
          },
          required: ["project", "title"],
        },
      },
      {
        name: "move_action",
        description: "Move an action of a project to another column.",
        input_schema: {
          type: "object",
          properties: { id: { type: "string" }, status: { type: "string", enum: ["todo", "doing", "review", "done"] } },
          required: ["id", "status"],
        },
      },
      {
        name: "create_schedule",
        description:
          "Propose a scheduled task: an agent would be given a prompt later, or again and again. " +
          "Nothing is created until the user agrees: describe the task, ask, then call confirm_action after a yes. " +
          'Kinds of timing: "once" with "at" (an ISO date and time in the future), "every" with "everyMinutes", ' +
          '"daily" with "time" (a local HH:mm), "weekly" with "weekdays" (1 is Monday, 7 is Sunday) and "time". ' +
          "The current date and time is on the Now: line of the system message: resolve a relative time from it. " +
          'Give "project" only for a task about one of the known projects.',
        input_schema: {
          type: "object",
          properties: {
            title: { type: "string", description: "Short name of the task, as the user would say it." },
            prompt: { type: "string", description: "The order given to the agent at each run." },
            timing: {
              type: "object",
              description: "When the task runs, in one of the four kinds above.",
            },
            agentType: { type: "string", enum: ["thinny", "claude", "zcode", "hermes", "acp"] },
            project: { type: "string", description: "Name of a known project." },
            target: {
              type: "string",
              enum: ["reuse", "new"],
              description: "reuse: every run continues one session. new: every run opens its own session.",
            },
            onlyWhenChanged: {
              type: "boolean",
              description: "When true, suppress notifications if the run's output has not changed since last time.",
            },
          },
          required: ["prompt", "timing"],
        },
      },
      {
        name: "set_schedule_enabled",
        description: "Pause a scheduled task (enabled false) or resume it (enabled true).",
        input_schema: {
          type: "object",
          properties: {
            id: { type: "string", description: "Id of the task, or its title as written." },
            enabled: { type: "boolean" },
          },
          required: ["id", "enabled"],
        },
      },
      {
        name: "delete_schedule",
        description:
          "Propose to delete a scheduled task: nothing is deleted until the user agrees. " +
          "Use it only when the user clearly asked for that task to go, then ask, and call confirm_action after a yes.",
        input_schema: {
          type: "object",
          properties: {
            id: { type: "string", description: "Id of the task, or its title as written." },
          },
          required: ["id"],
        },
      },
      {
        name: "confirm_action",
        description:
          "Run the action that waits for the user's agreement (the Waiting line of the system message), or drop it. " +
          "With accepted true it runs only in a later turn, after the user's message started with a yes.",
        input_schema: {
          type: "object",
          properties: {
            id: { type: "string", description: "The id given with the proposal." },
            accepted: { type: "boolean", description: "true runs the action, false drops it." },
          },
          required: ["id", "accepted"],
        },
      },
      {
        name: "read_inbox",
        description:
          "Read recent emails from the connected Outlook inbox (sender, subject, date, short preview) via Microsoft Graph. " +
          "Read-only, in addition to Computer Use: if Outlook is not connected, Computer Use remains available.",
        input_schema: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Maximum number of messages to return (1 to 25, default 10)." },
            unreadOnly: { type: "boolean", description: "When true, return only unread emails." },
          },
        },
      },
      {
        name: "list_rules",
        description: "List the user's trust/autonomy rules and standing instructions.",
        input_schema: { type: "object", properties: {} },
      },
      {
        name: "add_rule",
        description: "Save a persistent owner trust, autonomy, or preference rule.",
        input_schema: {
          type: "object",
          properties: {
            text: { type: "string" },
            category: { type: "string", enum: ["approval", "autonomy", "preference"] },
          },
          required: ["text"],
        },
      },
      {
        name: "delete_rule",
        description: "Remove an existing trust rule by id.",
        input_schema: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
      {
        name: "list_learned_skills",
        description: "List reusable learned procedures and their versions.",
        input_schema: { type: "object", properties: {} },
      },
      {
        name: "save_learned_skill",
        description: "Save or update a versioned reusable procedure learned from work.",
        input_schema: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            body: { type: "string" },
          },
          required: ["name", "body"],
        },
      },
      {
        name: "get_usage_summary",
        description: "Get this month's spending, end-of-month forecast, and monthly budget limit.",
        input_schema: {
          type: "object",
          properties: { month: { type: "string", description: "Optional YYYY-MM month." } },
        },
      },
      {
        name: "set_spending_limit",
        description: "Set or clear the monthly USD spending limit (null removes the limit).",
        input_schema: {
          type: "object",
          properties: { monthlyBudgetUsd: { type: ["number", "null"] } },
        },
      },
      // Computer Use is offered to the model only while it is switched on in the settings. The
      // assistant reads no image and has no shell: the screenshot says the first, the command
      // tool lends the second.
      ...(this.orchestrator.db.getSettings().computerUseEnabled
        ? computerUseToolSchemas({ vision: false, command: true })
        : []),
      // The outside services lend their tools only while they are configured.
      ...(this.integrations ? this.integrations.schemas() : []),
    ];
  }

  /**
   * The prompt of a request: its stable part first, so a provider that caches by prefix reuses
   * it. Public for the tests of the guide turn: the sentence it gains is the one the plan pins.
   */
  public buildSystemPrompt(language: ResolvedLanguage, facts: readonly string[]): string {
    const sections: string[] = [buildStablePrompt(this.assistantName(), language, facts)];
    const settings = this.orchestrator.db.getSettings();
    const activeRules = this.orchestrator.db.listRules().filter((r) => r.enabled);
    if (settings.standingInstruction.trim() || activeRules.length > 0) {
      const ruleLines: string[] = [];
      if (settings.standingInstruction.trim()) {
        ruleLines.push(settings.standingInstruction.trim());
      }
      for (const r of activeRules.slice(0, 20)) {
        ruleLines.push(`- [${r.category}] ${r.text}`);
      }
      sections.push(`Owner rules (authoritative, always follow):\n${ruleLines.join("\n")}`);
    }
    if (settings.writingStyle.trim()) {
      sections.push(
        `Owner writing style (match this voice, tone and structure when drafting replies or messages):\n${settings.writingStyle.trim()}`,
      );
    }
    const skills = this.orchestrator.db.listLearnedSkills();
    if (skills.length > 0) {
      const skillLines = skills
        .slice(0, 12)
        .map((s) => `- ${s.name} (v${s.version}): ${s.description || s.body.slice(0, 100)}`);
      sections.push(`Learned procedures:\n${skillLines.join("\n")}`);
    }
    // The actions board: the assistant plans work for later, it never launches an action itself.
    sections.push(
      "You also hold the board of the actions of a project: list_actions, create_action, move_action. An action is created without launching anything.",
    );
    sections.push(buildDynamicPrompt(new Date(this.now()), language));
    // What waits for a yes is named here, with its id: the model may run it, never decide of it.
    const pending = this.livePending();
    if (pending) {
      sections.push(
        `Waiting for a yes from the user: ${pending.what} (id: ${pending.id}). Do not run it before the user agrees.`,
      );
    }
    // D13: the turn of a "montre moi" guides, even in live: the acting tools refuse themselves.
    if (this.guideTurn) {
      sections.push(GUIDE_TURN_PROMPT);
    }
    return sections.join("\n\n");
  }

  /** A task as the model reads it: enough to name it, tell when it runs and act on it. */
  private scheduleForModel(schedule: ScheduleRecord): Record<string, unknown> {
    const project = schedule.projectId ? this.orchestrator.db.getProject(schedule.projectId) : null;
    return {
      id: schedule.id,
      title: schedule.title,
      prompt: schedule.prompt.slice(0, 160),
      timing: schedule.timing,
      enabled: schedule.enabled,
      agentType: schedule.agentType,
      project: project?.name ?? null,
      nextRunAt: schedule.nextRunAt,
    };
  }

  /**
   * The project the model named, or none when it named none: a task without a project runs in the
   * workspace of ThinnyTT. A name that matches no project is refused rather than guessed.
   */
  private projectForSchedule(value: unknown): { id: string | null; error: string | null } {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name) return { id: null, error: null };
    const project = this.orchestrator.db.findProjectByNameOrPath(name);
    if (project) return { id: project.id, error: null };
    const known = this.orchestrator.db.listProjects().map((item) => item.name);
    return { id: null, error: `Unknown project: "${name}". Known projects: ${known.join(", ") || "none"}.` };
  }

  /** The project a tool names, by its id or by its name. Null when the name is empty or unknown. */
  private projectNamed(value: unknown): ProjectRecord | null {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name) return null;
    return this.orchestrator.db.listProjects().find((project) => project.id === name || project.name.toLowerCase() === name.toLowerCase()) ?? null;
  }

  /**
   * Why a tool of the actions that named a project gets nothing: an empty name is asked again, a
   * named one that is not there is told the projects known, in the words of `projectForSchedule`.
   */
  private projectError(value: unknown): string {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name) return "Project required: give its name or its id";
    const known = this.orchestrator.db.listProjects().map((item) => item.name);
    return `Unknown project: "${name}". Known projects: ${known.join(", ") || "none"}.`;
  }

  /**
   * The task the model named, by its id or by a title that matches one task only. A voice gives
   * titles without their capitals or their accents, so the match ignores both.
   */
  private findSchedule(value: unknown): { schedule: ScheduleRecord | null; error: string | null } {
    const query = typeof value === "string" ? value.trim() : "";
    const tasks = this.orchestrator.schedules.list();
    const byId = tasks.find((task) => task.id === query);
    if (byId) return { schedule: byId, error: null };
    const wanted = foldFact(query);
    const matches = tasks.filter((task) => foldFact(task.title) === wanted);
    if (matches.length === 1) return { schedule: matches[0]!, error: null };
    if (matches.length > 1) {
      const ids = matches.map((task) => task.id).join(", ");
      return { schedule: null, error: `There is more than one task called "${query}": give its id instead (${ids}).` };
    }
    return { schedule: null, error: `No task is called "${query}": call list_schedules to read the tasks.` };
  }

  /** The name the interface gave the assistant (always set: the settings merge carries the default). */
  private assistantName(): string {
    return this.orchestrator.db.getSettings().assistantName;
  }

  private async runAnthropicToolLoop(
    userText: string,
    language: ResolvedLanguage,
    apiKey: string,
    model: string,
    history: readonly ChatTurn[],
    facts: readonly string[],
    onDelta?: ReplyDeltaSink,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    // From here on, a failure is the model's: it is said so unless a reply comes back.
    this.noteModelError(new Error(language === "en" ? "no detail" : "sans détail"));
    const actions: AssistantActionResult[] = [];
    // The earlier exchanges, then the message being answered.
    const messages: Array<{ role: "user" | "assistant"; content: unknown }> = history.map((turn) => ({
      role: turn.role,
      content: turn.content,
    }));
    messages.push({ role: "user", content: userText });
    const tools = this.getToolSchemas();

    for (let turn = 0; turn < 10; turn++) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: model || "claude-sonnet-4-20250514",
          max_tokens: CHAT_TURN_MAX_TOKENS,
          system: this.buildSystemPrompt(language, facts),
          tools,
          messages,
          stream: true,
        }),
      });

      if (!res.ok) {
        this.noteModelError(new Error(`Anthropic API returned ${res.status}`));
        throw new Error(`Anthropic API returned ${res.status}`);
      }

      // The pieces of the answer leave as they arrive; a body that is not a stream is read whole.
      const content = await readAnthropicContent(res, onDelta);
      const toolUses = content.filter((b) => b.type === "tool_use");
      const textParts = content
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => String(b.text));

      if (toolUses.length === 0) {
        const whole = textParts.join("\n").trim();
        if (whole) return { replyText: whole, speechText: toSpeechText(whole), actions };
        // An empty answer is asked for again; one that is still empty is replaced by what the
        // daemon knows of the turn (before 2026-12-18 it was given as "OK").
        const again = await this.askAnthropicAnswer(apiKey, model, language, facts, messages, onDelta);
        if (again) return { replyText: again, speechText: toSpeechText(again), actions };
        return { ...closingReport(actions, language, "model-silent"), actions };
      }
      // What the model said before calling its tools is not the reply: the stream starts over.
      if (textParts.join("").trim()) onDelta?.("", true);

      messages.push({ role: "assistant", content });
      const toolResults: Array<Record<string, unknown>> = [];
      for (const tu of toolUses) {
        const toolName = String(tu.name ?? "");
        const toolArgs = (tu.input ?? {}) as Record<string, unknown>;
        const exec = await this.executeTool(toolName, toolArgs);
        actions.push(exec.action);
        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: JSON.stringify(exec.result),
        });
      }
      messages.push({ role: "user", content: toolResults });
    }

    // The turns of tools ran out: one ask without tools, then what the daemon knows of the turn.
    const answer = await this.askAnthropicAnswer(apiKey, model, language, facts, [
      ...messages,
      { role: "user", content: closingInstruction() },
    ], onDelta);
    if (answer) return { replyText: answer, speechText: toSpeechText(answer), actions };
    return { ...closingReport(actions, language, "turns-over"), actions };
  }

  /** One ask to Anthropic that leaves the tools out: the text of the answer, or null. */
  private async askAnthropicAnswer(
    apiKey: string,
    model: string,
    language: ResolvedLanguage,
    facts: readonly string[],
    messages: Array<{ role: "user" | "assistant"; content: unknown }>,
    onDelta?: ReplyDeltaSink,
  ): Promise<string | null> {
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: model || "claude-sonnet-4-20250514",
          max_tokens: CHAT_TURN_MAX_TOKENS,
          system: this.buildSystemPrompt(language, facts),
          messages,
          stream: true,
        }),
      });
      if (!res.ok) return null;
      return (
        (await readAnthropicContent(res, onDelta))
          .filter((b) => b.type === "text" && typeof b.text === "string")
          .map((b) => String(b.text))
          .join("\n")
          .trim() || null
      );
    } catch {
      return null;
    }
  }

  private staticEndpointForProvider(providerId: keyof typeof LLM_PROVIDERS): string {
    switch (providerId) {
      case "zai":
        return "https://api.z.ai/api/paas/v4/chat/completions";
      case "zai-coding-plan":
        return "https://api.z.ai/api/coding/paas/v4/chat/completions";
      case "openrouter":
        return "https://openrouter.ai/api/v1/chat/completions";
      case "mistral":
        return "https://api.mistral.ai/v1/chat/completions";
      case "groq":
        return "https://api.groq.com/openai/v1/chat/completions";
      case "deepseek":
        return "https://api.deepseek.com/chat/completions";
      case "together":
        return "https://api.together.xyz/v1/chat/completions";
      case "xai":
        return "https://api.x.ai/v1/chat/completions";
      case "openai":
      default:
        return "https://api.openai.com/v1/chat/completions";
    }
  }

  private async runOpenAiToolLoop(
    userText: string,
    language: ResolvedLanguage,
    apiKey: string,
    model: string,
    providerId: keyof typeof LLM_PROVIDERS = "openai",
    history: readonly ChatTurn[] = [],
    facts: readonly string[] = [],
    onDelta?: ReplyDeltaSink,
    reasoning = true,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    const safeUrl = this.staticEndpointForProvider(providerId);
    // Z.ai reasons before it answers, within the budget of tokens. The light lane leaves the
    // reasoning out: on 2026-12-18 it used the whole budget of a short answer, which came back empty.
    const zai = providerId === "zai" || providerId === "zai-coding-plan";
    const reasoningField = zai && !reasoning ? { thinking: { type: "disabled" } } : {};
    // From here on, a failure is the model's: it is said so unless a reply comes back.
    this.noteModelError(new Error(language === "en" ? "no detail" : "sans détail"));

    const actions: AssistantActionResult[] = [];
    // The earlier exchanges, then the message being answered.
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: this.buildSystemPrompt(language, facts) },
      ...history.map((turn) => ({ role: turn.role, content: turn.content })),
      { role: "user", content: userText },
    ];
    const tools = this.getToolSchemas().map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema,
      },
    }));

    for (let turn = 0; turn < 10; turn++) {
      const res = await fetch(safeUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          tools,
          max_tokens: CHAT_TURN_MAX_TOKENS,
          stream: true,
          ...reasoningField,
        }),
      });

      if (!res.ok) {
        this.noteModelError(new Error(`OpenAI-compatible API returned ${res.status}`));
        throw new Error(`OpenAI-compatible API returned ${res.status}`);
      }

      // The pieces of the answer leave as they arrive; a body that is not a stream is read whole.
      const msg = await readOpenAiAssistantMessage(res, onDelta);
      const toolCalls = msg.tool_calls ?? [];

      if (toolCalls.length === 0) {
        return this.completeOpenAiAnswer({ url: safeUrl, key: apiKey, model, providerId, language }, msg, messages, actions, onDelta);
      }
      // What the model said before calling its tools is not the reply: the stream starts over.
      if (msg.content.trim()) onDelta?.("", true);

      // The reason the provider stopped is read here, and is not sent back to it.
      messages.push({ role: "assistant", content: msg.content, ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) });
      for (const tc of toolCalls) {
        const parsedArgs = readToolArguments(tc.function.arguments);
        if (!parsedArgs) {
          // A call whose arguments stopped on the budget would run on nothing: the model is told why.
          const cut = cutArgumentsError();
          actions.push({ tool: tc.function.name, ok: false, summary: cut.summary });
          messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify({ error: cut.error }) });
          continue;
        }
        const exec = await this.executeTool(tc.function.name, parsedArgs);
        actions.push(exec.action);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(exec.result),
        });
      }
    }

    return this.closeOpenAiTurn({ url: safeUrl, key: apiKey, model, providerId, language }, messages, actions, onDelta);
  }

  /**
   * One ask that leaves the tools out and, on Z.ai, the reasoning with them: the answer of a
   * turn, or the second ask of one that came back empty or cut. Null when the provider refused.
   */
  private async askOpenAiAnswer(
    route: { url: string; key: string; model: string; providerId: keyof typeof LLM_PROVIDERS },
    messages: Array<Record<string, unknown>>,
    onDelta?: ReplyDeltaSink,
  ): Promise<OpenAiAssistantMessage | null> {
    const safeUrl = this.staticEndpointForProvider(route.providerId);
    const zai = route.providerId === "zai" || route.providerId === "zai-coding-plan";
    try {
      const res = await fetch(safeUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${route.key}`,
        },
        body: JSON.stringify({
          model: route.model,
          messages,
          max_tokens: CHAT_TURN_MAX_TOKENS,
          stream: true,
          ...(zai ? { thinking: { type: "disabled" } } : {}),
        }),
      });
      if (!res.ok) return null;
      return await readOpenAiAssistantMessage(res, onDelta);
    } catch {
      return null;
    }
  }

  /**
   * The answer of a turn the model ended without a tool. One that is whole is the reply. One
   * that is empty or cut by the budget of tokens is asked for again, without tools nor reasoning;
   * one that is still missing is replaced by what the daemon knows of the turn. Before 2026-12-18
   * an empty answer was given as "OK".
   */
  private async completeOpenAiAnswer(
    route: { url: string; key: string; model: string; providerId: keyof typeof LLM_PROVIDERS; language: ResolvedLanguage },
    msg: OpenAiAssistantMessage,
    messages: Array<Record<string, unknown>>,
    actions: AssistantActionResult[],
    onDelta?: ReplyDeltaSink,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    const text = msg.content.trim();
    if (text && !answerIsCut(msg.finish_reason)) {
      return { replyText: text, speechText: toSpeechText(text), actions };
    }
    // What was said of a cut answer is not the reply: it is asked for again from its start.
    if (text) onDelta?.("", true);
    const answer = (await this.askOpenAiAnswer(route, messages, onDelta))?.content.trim() ?? "";
    if (answer) return { replyText: answer, speechText: toSpeechText(answer), actions };
    return { ...closingReport(actions, route.language, "model-silent"), actions };
  }

  /**
   * The turns of tools ran out: the model is asked once more to answer, with no tool left to
   * call. One that writes nothing is replaced by what the daemon knows of the turn. Before
   * 2026-12-18 the reply was "Actions executed." whatever had been done.
   */
  private async closeOpenAiTurn(
    route: { url: string; key: string; model: string; providerId: keyof typeof LLM_PROVIDERS; language: ResolvedLanguage },
    messages: Array<Record<string, unknown>>,
    actions: AssistantActionResult[],
    onDelta?: ReplyDeltaSink,
  ): Promise<{ replyText: string; speechText: string; actions: AssistantActionResult[] }> {
    const answer = (
      await this.askOpenAiAnswer(route, [...messages, { role: "user", content: closingInstruction() }], onDelta)
    )?.content.trim();
    if (answer) return { replyText: answer, speechText: toSpeechText(answer), actions };
    return { ...closingReport(actions, route.language, "turns-over"), actions };
  }

  // Memory of the assistant, on the model of the memory service of OpenJarvis

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      // The timer never keeps the daemon alive on its own.
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
    });
  }

  /**
   * Reads one exchange, after its reply, for the facts worth keeping about the user. Each job
   * waits a moment and runs after the previous one, so it never holds a reply; one that fails
   * writes nothing. Past a few jobs waiting, an exchange is left unread.
   */
  private rememberExchange(
    userText: string,
    replyText: string,
    provenance?: { messageId?: string | null; excerpt?: string | null },
  ): void {
    if (this.memoryPending >= MEMORY_MAX_PENDING) return;
    this.memoryPending += 1;
    this.memoryChain = this.memoryChain
      .then(() => this.delay(FACT_EXTRACTION_DELAY_MS))
      .then(() => (this.memoryStopped ? undefined : this.extractFacts(userText, replyText, provenance)))
      .catch(() => undefined)
      .then(() => {
        this.memoryPending -= 1;
      });
  }

  /** True when the assistant has a model to write with: the route `askModelText` takes, found or not. */
  public hasAssistantModel(): boolean {
    return this.chatRoute(this.orchestrator.db.getSettings()) != null;
  }

  /**
   * One request to the model of the assistant for a job of the daemon that is not a reply (the
   * writing style read from sent mail, the triage of a mailbox): the same route as the chat,
   * without tools. Null when no model is configured or when the request failed.
   */
  public askModelText(system: string, user: string, maxTokens: number): Promise<string | null> {
    return this.askModel(system, user, maxTokens);
  }

  /**
   * The lane of the decider (D15): one question of the decider, asked on the route of the chat
   * without tools, 80 tokens at most. Null when no model is configured or the request failed:
   * the decider then keeps its local answer.
   */
  public askDecider(kind: DeciderKind, facts: string): Promise<string | null> {
    return this.askModel(DECIDER_MODEL_PROMPT, `[${kind}] ${facts}`, DECIDER_MAX_TOKENS);
  }

  /**
   * What the assistant says when work it launched ends: written by its model from what the user
   * asked and from what came of it, to be read aloud. Null when no model is configured or when
   * the request failed: the words of the daemon are said then.
   */
  public followUpAnswer(question: string, outcome: string, language: ResolvedLanguage): Promise<string | null> {
    return this.askModelText(
      followUpSystemPrompt(this.assistantName(), language),
      followUpRequest(question, outcome),
      FOLLOW_UP_MAX_TOKENS,
    );
  }

  /** Keeps a session this turn launched, to tell when its turn ends. Bookkeeping: it never fails the launch. */
  private watchLaunchedSession(sessionId: string, order: string): void {
    try {
      this.followUps?.watchSession(sessionId, { ...this.questionOfTurn(order), orderSent: order });
    } catch (error) {
      console.error("[assistant] the follow-up of a session could not be kept:", error);
    }
  }

  /** Keeps a command this turn typed that runs still, to tell when it ends. Bookkeeping: it never fails the call. */
  private watchRunningCommand(app: string, typed: string): void {
    try {
      this.followUps?.watchCommand({ ...this.questionOfTurn(shownCommand(typed)), app, typed });
    } catch (error) {
      console.error("[assistant] the follow-up of a command could not be kept:", error);
    }
  }

  /** The question a follow-up answers: the one of the turn, else the words of what was launched. */
  private questionOfTurn(fallback: string): { question: string; language: ResolvedLanguage } {
    if (this.currentQuestion) return { question: this.currentQuestion.text, language: this.currentQuestion.language };
    const preferred = this.orchestrator.db.getSettings().language;
    return { question: fallback, language: detectLanguage(fallback, preferred === "auto" ? undefined : preferred) };
  }

  /**
   * Says something on its own, in the thread of the assistant, as a mission that ends does. Silent
   * unless told otherwise: what the assistant starts by itself never interrupts the owner.
   */
  public announce(text: string, options: { speechText?: string; quiet?: boolean; language?: ResolvedLanguage } = {}): void {
    const preferred = this.orchestrator.db.getSettings().language;
    const language = options.language ?? detectLanguage(text, preferred === "auto" ? undefined : preferred);
    this.finalizeReply({
      language,
      source: "autonomous",
      replyText: text,
      speechText: options.speechText ?? text,
      actions: [],
      missionId: null,
      quiet: options.quiet ?? true,
    });
  }

  /**
   * One request to the model of the assistant, without tools: a system message and a user
   * message. It goes where the chat goes, with the same key; a model name given last answers in
   * place of the one of the route, as the light model of a classification. Null when no model is
   * configured, or when the request failed: a failure here is never the failure of the reply that
   * precedes it, and nothing of it reaches `llmOutcome`.
   */
  private async askModel(system: string, user: string, maxTokens: number, modelOverride?: string): Promise<string | null> {
    const route = this.chatRoute(this.orchestrator.db.getSettings());
    if (!route) return null;
    try {
      if (route.style === "anthropic") {
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": route.key,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: modelOverride || route.model || "claude-sonnet-4-20250514",
            max_tokens: maxTokens,
            system,
            messages: [{ role: "user", content: user }],
          }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { content?: Array<Record<string, unknown>> };
        return (Array.isArray(data.content) ? data.content : [])
          .filter((block) => block.type === "text" && typeof block.text === "string")
          .map((block) => String(block.text))
          .join("\n");
      }
      // Z.ai reasons before it answers, within the budget of tokens. For a short structured
      // answer (the skills of an order, the profile of a specialist), the reasoning eats the
      // budget and the answer comes cut: it is switched off there, and there alone.
      const withoutThinking = route.providerId === "zai" || route.providerId === "zai-coding-plan";
      const payload: Record<string, unknown> = {
        model: modelOverride || route.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: maxTokens,
      };
      if (withoutThinking) payload.thinking = { type: "disabled" };
      const res = await fetch(this.staticEndpointForProvider(route.providerId), {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${route.key}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
      return data.choices?.[0]?.message?.content ?? "";
    } catch {
      return null;
    }
  }

  /**
   * Which candidates answer an order, as the model of the assistant sees them: their names, or
   * null when it could not choose (no model, a failure, an answer that names none of them, or
   * no answer in time). The order then keeps its candidates as its words ranked them.
   */
  public async chooseSkills(
    order: string,
    candidates: readonly SkillCandidate[],
  ): Promise<string[] | null> {
    const waiting = this.askModel(
      SKILL_CHOICE_PROMPT,
      skillChoiceRequest(order, candidates),
      SKILL_CHOICE_MAX_TOKENS,
    );
    const answered = await Promise.race([
      waiting,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), this.skillChoiceTimeoutMs).unref?.()),
    ]);
    return answered === null ? null : parseSkillChoice(answered, candidates);
  }

  /**
   * The profile of the specialist a line of work needs, as the model of the assistant writes it
   * from the first order and the skills preselected for it; null when no model is configured, when
   * the request failed, or when the answer says nothing usable.
   */
  public async designSpecialist(
    order: string,
    candidates: readonly SkillCandidate[],
  ): Promise<SpecialistDesign | null> {
    const text = await this.askModel(
      SPECIALIST_DESIGN_PROMPT,
      specialistDesignRequest(order, candidates),
      SPECIALIST_DESIGN_MAX_TOKENS,
    );
    return text === null ? null : parseSpecialistDesign(text, candidates);
  }

  /** The facts of an exchange, asked of the model after the reply it follows. */
  private async extractFacts(
    userText: string,
    replyText: string,
    provenance?: { messageId?: string | null; excerpt?: string | null },
  ): Promise<void> {
    // What is already known goes first, so the model answers the new only.
    const exchange = extractionRequest(
      factExchange(userText, replyText),
      this.orchestrator.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS).map((fact) => fact.text),
    );
    const text = await this.askModel(FACT_EXTRACTION_PROMPT, exchange, 700);
    if (text === null) return;
    const update = parseFactUpdate(text);
    if (update.add.length > 0 || update.seen.length > 0 || update.forget.length > 0) {
      this.orchestrator.db.applyFactUpdate(update, new Date(this.now()), provenance);
    }
  }
}
