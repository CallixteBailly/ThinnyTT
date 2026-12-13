import {
  isSessionVisibleInSlime,
  type AgentType,
  type JarvisActionResult,
  type JarvisMessage,
  type JarvisMission,
  type JarvisSpeakPayload,
  type LanguageCode,
  type MissionStep,
  type ResolvedLanguage,
  type ScheduleRecord,
  type ScheduleTiming,
  type SessionRecord,
  type ThinnySettings,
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
  parseFacts,
  type ChatTurn,
} from "./assistant-memory";
import { computerBatchFromTool, computerRequestFromTool, computerUseToolSchemas } from "./computer-use-tools";
import { getGitDiff } from "./git";
import { compatKeyOrigin, defaultProviderForCompatKey, type CompatKeyOrigin } from "./llm-keys";
import { LLM_PROVIDERS } from "./llm-providers";
import type { ThinnyOrchestrator } from "./orchestrator";
import { ToolLoopGuard } from "./tool-loop-guard";
import { SpokenReplies } from "./voice-echo";

export interface JarvisInput {
  text: string;
  language?: LanguageCode;
  source: "voice" | "text";
  autonomous?: boolean;
}

export interface JarvisReply {
  speakId: string;
  message: JarvisMessage;
  replyText: string;
  speechText: string;
  language: ResolvedLanguage;
  actions: JarvisActionResult[];
  missionId: string | null;
}

export interface JarvisSupervisorOptions {
  /**
   * When true the assistant recalls the conversation and what it learned about the user. Off
   * unless the daemon turns it on, like the scheduler and the base of skills: a supervisor built
   * bare makes no call behind a reply.
   */
  memory?: boolean;
  /** The clock the assistant reads the current time from, so its answers agree with the scheduler. */
  now?: () => number;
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

const SCHEDULE_AGENTS: readonly AgentType[] = ["claude", "zcode", "hermes", "acp"];
const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The answer of a tool that did nothing, with the reason for the model. */
function refused(toolName: string, error: string) {
  return { ok: false, result: { error }, action: { tool: toolName, ok: false, summary: error } };
}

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

function toSpeechText(markdown: string, maxLen = 220): string {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#+\s*/gm, "")
    .replace(/^[-*]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastPeriod = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (lastPeriod > maxLen * 0.45) {
    return cut.slice(0, lastPeriod + 1).trim();
  }
  return `${cut.trim()}...`;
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

export class JarvisSupervisor {
  private readonly orchestrator: ThinnyOrchestrator;
  private readonly missionPromises = new Map<string, Promise<JarvisMission>>();
  private readonly missionPlans = new Map<string, PlannedStep[]>();
  private readonly stoppedMissions = new Set<string>();
  /** What Jarvis said aloud lately, so its own voice coming back through the microphone is not an order. */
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

  constructor(orchestrator: ThinnyOrchestrator, options: JarvisSupervisorOptions = {}) {
    this.orchestrator = orchestrator;
    this.memoryWired = options.memory === true;
    this.now = options.now ?? (() => Date.now());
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

  public listMissions(): JarvisMission[] {
    return this.orchestrator.db.listMissions();
  }

  public waitForMission(missionId: string): Promise<JarvisMission> | null {
    return this.missionPromises.get(missionId) ?? null;
  }

  public async stopMission(missionId: string): Promise<JarvisMission | null> {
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

    const updated: JarvisMission = {
      ...mission,
      status: "stopped",
      summary:
        mission.language === "en"
          ? "Mission stopped by user."
          : "Mission arretee par l'utilisateur.",
      updatedAt: new Date().toISOString(),
    };
    this.orchestrator.db.upsertMission(updated);
    this.orchestrator.emit({ type: "jarvis.mission_updated", payload: updated });
    return updated;
  }

  public resumeMission(
    missionId: string,
    opts?: { skipFailedStep?: boolean; retryPrompt?: string },
  ): JarvisMission | null {
    const existing = this.orchestrator.db.getMission(missionId);
    if (!existing) return null;
    if (existing.status !== "waiting_human") {
      return existing;
    }

    const resumedMission: JarvisMission = {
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
        this.orchestrator.retrySession(targetStep.sessionId);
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
    this.orchestrator.emit({ type: "jarvis.mission_updated", payload: resumedMission });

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

  public async handleMessage(input: JarvisInput): Promise<JarvisReply> {
    const settings = this.orchestrator.db.getSettings();
    // Each message counts its tool calls from zero.
    this.loopGuard.reset();
    const preferredLang =
      input.language && input.language !== "auto"
        ? input.language
        : settings.language !== "auto"
          ? settings.language
          : "auto";
    const language = detectLanguage(input.text, preferredLang);

    // After a reply the microphone stays open for a follow-up, and the speakers send the reply back.
    if (input.source === "voice" && this.spoken.echoes(input.text)) {
      return this.ignoreEcho(input.text, language);
    }

    // Read before the message is stored, so the history holds what came before it.
    const remember = this.memoryOn();
    const history = remember
      ? buildConversationHistory(this.orchestrator.db.listJarvisMessages(HISTORY_LOOKBACK), null)
      : [];
    const userMsg = this.orchestrator.db.addJarvisMessage({
      role: "user",
      source: input.source,
      language,
      text: input.text,
      speechText: null,
      actions: [],
      missionId: null,
    });
    this.orchestrator.emit({ type: "jarvis.message", payload: userMsg });

    this.orchestrator.setVoiceState(
      "thinking",
      language === "en" ? `${settings.assistantName} thinking...` : `${settings.assistantName} reflechit...`,
    );

    try {
      // Who are you: answered from the setting, whatever the provider, before any model is called.
      const nameAnswer = answerNameQuestion(input.text, language, settings.assistantName);
      if (nameAnswer) {
        return this.finalizeReply({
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
        const replyText =
          language === "en"
            ? `Autonomous mission started (${mission.steps.length} step${mission.steps.length > 1 ? "s" : ""}): ${mission.goal}`
            : `Mission autonome lancee (${mission.steps.length} etape${mission.steps.length > 1 ? "s" : ""}) : ${mission.goal}`;
        const speechText =
          language === "en"
            ? `Mission started with ${mission.steps.length} step${mission.steps.length > 1 ? "s" : ""}. I will report back when it finishes.`
            : `Mission lancee en ${mission.steps.length} etape${mission.steps.length > 1 ? "s" : ""}. Je te tiens au courant des que c'est termine.`;

        return this.finalizeReply({
          language,
          source: input.source,
          replyText,
          speechText,
          actions: [
            {
              tool: "start_mission",
              ok: true,
              summary: `Mission ${mission.id} (${mission.steps.length} steps)`,
            },
          ],
          missionId: mission.id,
        });
      }

      // Use cloud LLM tool-calling if enabled and API key is available
      const llmReply = await this.tryCloudLlm(input.text, language, history, remember);
      if (llmReply) {
        // An agent run as the supervisor through its CLI is not an API to ask again.
        if (remember && settings.jarvisProvider !== "local-cli") {
          this.rememberExchange(input.text, llmReply.replyText);
        }
        return this.finalizeReply({
          language,
          source: input.source,
          replyText: llmReply.replyText,
          speechText: llmReply.speechText,
          actions: llmReply.actions,
          missionId: null,
        });
      }

      // Deterministic FR/EN command router (zero API keys required)
      const routed = await this.routeDeterministic(input.text, language);
      return this.finalizeReply({
        language,
        source: input.source,
        replyText: routed.replyText,
        speechText: routed.speechText,
        actions: routed.actions,
        missionId: routed.missionId ?? null,
      });
    } finally {
      this.orchestrator.setVoiceState("idle");
    }
  }

  /**
   * Persist and broadcast a Jarvis reply.
   *
   * Speech deduplication contract:
   * Every Jarvis reply generates a fresh `speakId` (independent of `message.id`).
   * The daemon emits at most ONE `jarvis.speak` event with this `speakId`, and
   * `POST /api/jarvis/message` returns the identical `speakId` in its JSON body.
   * Native shells deduplicate spoken TTS playback on `speakId` across both channels.
   */
  private finalizeReply(params: {
    language: ResolvedLanguage;
    source: "voice" | "text" | "autonomous";
    replyText: string;
    speechText: string;
    actions: JarvisActionResult[];
    missionId: string | null;
  }): JarvisReply {
    const cleanSpeech = toSpeechText(params.speechText || params.replyText);
    const speakId = crypto.randomUUID();
    const jarvisMsg = this.orchestrator.db.addJarvisMessage({
      role: "jarvis",
      source: params.source,
      language: params.language,
      text: params.replyText,
      speechText: cleanSpeech,
      actions: params.actions,
      missionId: params.missionId,
    });

    this.orchestrator.emit({ type: "jarvis.message", payload: jarvisMsg });

    const settings = this.orchestrator.db.getSettings();
    if (settings.ttsEnabled && settings.autoSpeakReplies) {
      this.spoken.remember(cleanSpeech);
      const speakPayload: JarvisSpeakPayload = {
        speakId,
        text: params.replyText,
        speechText: cleanSpeech,
        language: params.language,
        messageId: jarvisMsg.id,
      };
      this.orchestrator.emit({
        type: "jarvis.speak",
        payload: speakPayload,
      });
    }

    return {
      speakId,
      message: jarvisMsg,
      replyText: params.replyText,
      speechText: cleanSpeech,
      language: params.language,
      actions: params.actions,
      missionId: params.missionId,
    };
  }

  /**
   * The microphone sent back a sentence Jarvis just said. Nothing is launched, and nothing is said
   * aloud: an answer would be heard again in turn. The thread keeps the trace of what was heard.
   */
  private ignoreEcho(heard: string, language: ResolvedLanguage): JarvisReply {
    const actions: JarvisActionResult[] = [{ tool: "ignored_echo", ok: false, summary: heard }];
    const text =
      language === "en"
        ? `I heard my own reply coming back through the microphone, so I did nothing: "${truncateSummary(heard, 120)}".`
        : `J'ai entendu ma propre réponse revenir par le micro, je ne fais rien : « ${truncateSummary(heard, 120)} ».`;
    const message = this.orchestrator.db.addJarvisMessage({
      role: "jarvis",
      source: "voice",
      language,
      text,
      speechText: "",
      actions,
      missionId: null,
    });
    this.orchestrator.emit({ type: "jarvis.message", payload: message });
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

  // Tool Registry

  public async executeTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; result: unknown; action: JarvisActionResult }> {
    // A model that repeats an action is stopped before it acts again.
    const verdict = this.loopGuard.check(toolName, args);
    if (verdict.blocked) {
      return {
        ok: false,
        result: { error: verdict.reason },
        action: { tool: toolName, ok: false, summary: verdict.reason },
      };
    }
    try {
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

        case "create_session": {
          const agentType = (args.agentType as AgentType | undefined) ?? this.orchestrator.db.getSettings().defaultAgent;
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
              cwd = process.cwd();
            }
          }

          const prompt = typeof args.prompt === "string" ? args.prompt : undefined;
          const title = typeof args.title === "string" ? args.title : undefined;
          const { session } = await this.orchestrator.createSession({
            projectId,
            cwd,
            agentType,
            title,
            prompt,
          });
          return {
            ok: true,
            result: session,
            action: {
              tool: toolName,
              ok: true,
              summary: `Created ${session.agentType} session "${session.title}" on ${session.projectName}`,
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
          const { session } = this.orchestrator.sendMessageToSession(target.id, prompt);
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

        case "computer_status": {
          const status = await this.orchestrator.computerUse.getStatus();
          return {
            ok: status.available,
            result: status,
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
          return {
            ok: res.ok,
            result: res,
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
          return {
            ok: res.ok,
            result: res.ok ? res.data : { error: res.error },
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

        case "create_schedule": {
          const project = this.projectForSchedule(args.project);
          if (project.error) return refused(toolName, project.error);
          const schedule = this.orchestrator.schedules.create({
            title: args.title,
            prompt: args.prompt,
            agentType: scheduleAgentType(args.agentType, this.orchestrator.db.getSettings().defaultAgent),
            timing: args.timing,
            projectId: project.id,
            target: args.target === "new" ? "new" : undefined,
          });
          return {
            ok: true,
            result: {
              schedule: this.scheduleForModel(schedule),
              note: "Tell the user what was created and when it runs next. To undo it, call delete_schedule with this id.",
            },
            action: {
              tool: toolName,
              ok: true,
              summary: `Scheduled task created: "${schedule.title}" (${describeScheduleTiming(schedule.timing)}, ${schedule.agentType})`,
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
          const removed = this.orchestrator.schedules.delete(found.schedule.id);
          const summary = removed
            ? `Deleted "${found.schedule.title}"`
            : `Could not delete "${found.schedule.title}"`;
          return {
            ok: removed,
            result: removed ? { deleted: found.schedule.id } : { error: summary },
            action: { tool: toolName, ok: removed, summary },
          };
        }

        default:
          return {
            ok: false,
            result: { error: `Unknown tool: ${toolName}` },
            action: { tool: toolName, ok: false, summary: `Unknown tool: ${toolName}` },
          };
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
  ): { mission: JarvisMission; completionPromise: Promise<JarvisMission> } {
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

    const mission: JarvisMission = {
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
    this.orchestrator.emit({ type: "jarvis.mission_updated", payload: mission });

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
    mission: JarvisMission,
    planned: PlannedStep[],
    startIndex = 0,
    initialOverridePrompt?: string,
  ): Promise<JarvisMission> {
    const maxRetries = Math.max(0, this.orchestrator.db.getSettings().jarvisMaxRetries);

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
      this.orchestrator.emit({ type: "jarvis.mission_updated", payload: mission });

      let sessionId = step.sessionId;
      if (sessionId && this.orchestrator.db.getSession(sessionId)) {
        // Ensure a previously errored session is cleared before continuing
        this.orchestrator.retrySession(sessionId);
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
        this.orchestrator.emit({ type: "jarvis.mission_updated", payload: mission });

        const { turnPromise } = this.orchestrator.sendMessageToSession(sessionId, currentPrompt, { taskRecap: true });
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
        this.orchestrator.emit({ type: "jarvis.mission_updated", payload: mission });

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
      this.orchestrator.emit({ type: "jarvis.mission_updated", payload: mission });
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
    this.orchestrator.emit({ type: "jarvis.mission_updated", payload: mission });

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

  private async routeDeterministic(
    rawText: string,
    language: ResolvedLanguage,
  ): Promise<{ replyText: string; speechText: string; actions: JarvisActionResult[]; missionId?: string | null }> {
    const text = rawText.trim();
    const lower = text.toLowerCase();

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
    // looks like a concrete multi-word task runs as a single-step mission. A model that failed is
    // not "no model to ask": nobody understood the sentence, so nothing is started on it.
    const settings = this.orchestrator.db.getSettings();
    if (
      this.llmOutcome !== "error" &&
      settings.jarvisAutonomousEnabled &&
      text.split(/\s+/).length >= 5 &&
      this.orchestrator.db.listProjects().length > 0
    ) {
      const { mission } = this.startAutonomousMission(text, language);
      return {
        replyText:
          language === "en"
            ? `I created an autonomous mission to handle this: ${mission.goal}`
            : `J'ai lance une mission autonome pour traiter cela : ${mission.goal}`,
        speechText:
          language === "en"
            ? "On it. I started an autonomous mission and will notify you when done."
            : "Je m'en occupe. Mission autonome lancee, je te previens des que c'est termine.",
        actions: [{ tool: "start_mission", ok: true, summary: `Mission ${mission.id}` }],
        missionId: mission.id,
      };
    }

    return this.unansweredReply(language);
  }

  // Nothing recognised the order and no model answered. The reply says which one is missing: a
  // question asked in conversation must not be answered by the menu of commands as if it worked.
  private unansweredReply(language: ResolvedLanguage): {
    replyText: string;
    speechText: string;
    actions: JarvisActionResult[];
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
  ): Promise<{ replyText: string; speechText: string; actions: JarvisActionResult[] } | null> {
    const settings = this.orchestrator.db.getSettings();
    this.llmOutcome = "ok";
    this.llmError = "";
    if (settings.jarvisProvider === "deterministic") {
      this.llmOutcome = "off";
      return null;
    }

    if (settings.jarvisProvider === "local-cli") {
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
    if (!route) {
      this.llmOutcome = "no-key";
      return null;
    }
    // What the assistant keeps about the user goes into the prompt, as notes.
    const facts = remember
      ? this.orchestrator.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS).map((fact) => fact.text)
      : [];
    try {
      return route.style === "anthropic"
        ? await this.runAnthropicToolLoop(userText, language, route.key, route.model, history, facts)
        : await this.runOpenAiToolLoop(userText, language, route.key, route.model, route.providerId, history, facts);
    } catch {
      return null;
    }
  }

  /**
   * The model the assistant talks to, given the provider of the settings and the keys of the
   * environment. The first route that applies is the one.
   *
   * The outbound request host is NEVER derived from user input. `jarvisProvider` and
   * `jarvisBaseUrl` are only used as lookup keys into the static LLM_PROVIDERS table,
   * and the exact HTTPS endpoint is rebuilt from trusted constants.
   */
  private chatRoute(settings: ThinnySettings): ChatRoute | null {
    // Keys come from the environment: a variable set at launch, or the one the daemon fills
    // from the Keychain, where the settings keep the key of the assistant.
    const assistantKey = process.env.THINNY_ASSISTANT_KEY?.trim() || "";
    const envAnthropic = process.env.ANTHROPIC_API_KEY?.trim() || "";
    const envOpenai = process.env.OPENAI_API_KEY?.trim() || "";
    // The key saved in the app serves the provider chosen in the settings, nowhere else.
    const anthropicKey = envAnthropic || (settings.jarvisProvider === "anthropic" ? assistantKey : "");
    const openaiKey = settings.jarvisProvider === "openai" ? envOpenai || assistantKey : "";
    const compatKey =
      process.env.JARVIS_LLM_API_KEY?.trim() ||
      process.env.ZAI_API_KEY?.trim() ||
      process.env.OPENROUTER_API_KEY?.trim() ||
      assistantKey ||
      envOpenai;
    const compatProviderId = this.pickCompatProviderId(settings);

    if (
      settings.jarvisProvider === "openai-compatible" &&
      compatProviderId !== null &&
      compatKey.length > 0
    ) {
      return {
        style: "openai",
        key: compatKey,
        model: settings.jarvisModel?.trim() || "glm-5.4",
        providerId: compatProviderId,
      };
    }

    if (
      (settings.jarvisProvider === "anthropic" || settings.jarvisProvider === "auto") &&
      anthropicKey.length > 0
    ) {
      return { style: "anthropic", key: anthropicKey, model: settings.jarvisModel, providerId: "anthropic" };
    }

    if (
      (settings.jarvisProvider === "openai" || settings.jarvisProvider === "auto") &&
      (openaiKey.length > 0 || compatKey.length > 0)
    ) {
      return {
        style: "openai",
        key: openaiKey || compatKey,
        model: settings.jarvisModel?.trim() || "gpt-5.4-mini",
        providerId:
          settings.jarvisProvider === "auto" && compatProviderId ? compatProviderId : "openai",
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
    const raw = (settings.jarvisBaseUrl || process.env.JARVIS_LLM_BASE_URL || "").trim();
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
  ): Promise<{ replyText: string; speechText: string; actions: JarvisActionResult[] } | null> {
    const settings = this.orchestrator.db.getSettings();
    const modelChoice = settings.jarvisModel.trim().toLowerCase();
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
      const actions: JarvisActionResult[] = [];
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
        name: "create_session",
        description: "Start a new coding agent session on a project.",
        input_schema: {
          type: "object",
          properties: {
            agentType: { type: "string", enum: ["claude", "zcode", "hermes", "acp"] },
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
        name: "create_schedule",
        description:
          "Create a scheduled task: an agent is given a prompt later, or again and again. " +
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
            agentType: { type: "string", enum: ["claude", "zcode", "hermes", "acp"] },
            project: { type: "string", description: "Name of a known project." },
            target: {
              type: "string",
              enum: ["reuse", "new"],
              description: "reuse: every run continues one session. new: every run opens its own session.",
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
        description: "Delete a scheduled task. Use it only when the user clearly asked for that task to go.",
        input_schema: {
          type: "object",
          properties: {
            id: { type: "string", description: "Id of the task, or its title as written." },
          },
          required: ["id"],
        },
      },
      // Computer Use is offered to the model only while it is switched on in the settings.
      ...(this.orchestrator.db.getSettings().computerUseEnabled ? computerUseToolSchemas() : []),
    ];
  }

  /** The prompt of a request: its stable part first, so a provider that caches by prefix reuses it. */
  private buildSystemPrompt(language: ResolvedLanguage, facts: readonly string[]): string {
    return `${buildStablePrompt(this.assistantName(), language, facts)}\n\n${buildDynamicPrompt(new Date(this.now()), language)}`;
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
  ): Promise<{ replyText: string; speechText: string; actions: JarvisActionResult[] }> {
    // From here on, a failure is the model's: it is said so unless a reply comes back.
    this.noteModelError(new Error(language === "en" ? "no detail" : "sans détail"));
    const actions: JarvisActionResult[] = [];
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
          max_tokens: 600,
          system: this.buildSystemPrompt(language, facts),
          tools,
          messages,
        }),
      });

      if (!res.ok) {
        this.noteModelError(new Error(`Anthropic API returned ${res.status}`));
        throw new Error(`Anthropic API returned ${res.status}`);
      }

      const data = (await res.json()) as {
        content?: Array<Record<string, unknown>>;
        stop_reason?: string;
      };
      const content = Array.isArray(data.content) ? data.content : [];
      const toolUses = content.filter((b) => b.type === "tool_use");
      const textParts = content
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => String(b.text));

      if (toolUses.length === 0) {
        const replyText = textParts.join("\n").trim() || "OK";
        return { replyText, speechText: toSpeechText(replyText), actions };
      }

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

    const fallback = language === "en" ? "Actions executed." : "Actions executees.";
    return { replyText: fallback, speechText: fallback, actions };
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
  ): Promise<{ replyText: string; speechText: string; actions: JarvisActionResult[] }> {
    const safeUrl = this.staticEndpointForProvider(providerId);
    // From here on, a failure is the model's: it is said so unless a reply comes back.
    this.noteModelError(new Error(language === "en" ? "no detail" : "sans détail"));

    const actions: JarvisActionResult[] = [];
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
          max_tokens: 600,
        }),
      });

      if (!res.ok) {
        this.noteModelError(new Error(`OpenAI-compatible API returned ${res.status}`));
        throw new Error(`OpenAI-compatible API returned ${res.status}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              function: { name: string; arguments: string };
            }>;
          };
        }>;
      };

      const msg = data.choices?.[0]?.message;
      const toolCalls = msg?.tool_calls ?? [];

      if (toolCalls.length === 0) {
        const replyText = (msg?.content ?? "").trim() || "OK";
        return { replyText, speechText: toSpeechText(replyText), actions };
      }

      messages.push(msg as Record<string, unknown>);
      for (const tc of toolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
        } catch {
          parsedArgs = {};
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

    const fallback = language === "en" ? "Actions executed." : "Actions executees.";
    return { replyText: fallback, speechText: fallback, actions };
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
  private rememberExchange(userText: string, replyText: string): void {
    if (this.memoryPending >= MEMORY_MAX_PENDING) return;
    this.memoryPending += 1;
    this.memoryChain = this.memoryChain
      .then(() => this.delay(FACT_EXTRACTION_DELAY_MS))
      .then(() => (this.memoryStopped ? undefined : this.extractFacts(userText, replyText)))
      .catch(() => undefined)
      .then(() => {
        this.memoryPending -= 1;
      });
  }

  /**
   * One request to the model of the assistant, without tools, for the facts of an exchange.
   * It goes where the chat goes, with the same key. A failure of the model here is not the
   * failure of the reply that precedes it: nothing of it reaches `llmOutcome`.
   */
  private async extractFacts(userText: string, replyText: string): Promise<void> {
    const route = this.chatRoute(this.orchestrator.db.getSettings());
    if (!route) return;
    // What is already known goes first, so the model answers the new only.
    const exchange = extractionRequest(
      factExchange(userText, replyText),
      this.orchestrator.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS).map((fact) => fact.text),
    );
    let text = "";
    if (route.style === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": route.key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: route.model || "claude-sonnet-4-20250514",
          max_tokens: 700,
          system: FACT_EXTRACTION_PROMPT,
          messages: [{ role: "user", content: exchange }],
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { content?: Array<Record<string, unknown>> };
      text = (Array.isArray(data.content) ? data.content : [])
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => String(block.text))
        .join("\n");
    } else {
      const res = await fetch(this.staticEndpointForProvider(route.providerId), {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${route.key}`,
        },
        body: JSON.stringify({
          model: route.model,
          messages: [
            { role: "system", content: FACT_EXTRACTION_PROMPT },
            { role: "user", content: exchange },
          ],
          max_tokens: 700,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
      text = data.choices?.[0]?.message?.content ?? "";
    }
    const facts = parseFacts(text);
    if (facts.length > 0) this.orchestrator.db.addAssistantFacts(facts, "auto");
  }
}
