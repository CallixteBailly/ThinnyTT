/**
 * The readiness of ThinnyTT on this Mac (D7): eight checks, each ok, problem or optional, the
 * page of System Settings or the tab of the console that fixes each problem, and the file
 * ~/.thinnytt/readiness.json written when the report changes. The shell alone knows the
 * microphone, the recognition and the hotkey: it posts them. The helper alone knows
 * Accessibility and Screen Recording: it is asked only while Computer Use is on, at most once
 * a minute. A failure of a probe, of the helper or of a write never fails a request.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  READINESS_CHECK_IDS,
  readinessSentence,
  readinessSettingsTab,
  readinessSettingsUrl,
  type ReadinessCheck,
  type ReadinessCheckId,
  type ReadinessFix,
  type ReadinessReport,
  type ShellReadiness,
  type ThinnySettings,
} from "@thinnytt/shared";

/** A post of the shell older than this counts as no shell (D7). */
export const SHELL_FRESH_MS = 5 * 60 * 1000;
/** The helper is asked again at most once a minute (D7). */
export const PROBE_TTL_MS = 60 * 1000;

export interface HelperProbe {
  accessibility: boolean;
  screenRecording: boolean;
}

export interface ReadinessServiceOptions {
  getSettings: () => ThinnySettings;
  /** What the helper says of its permissions; null when it cannot be asked. */
  probeHelper: () => Promise<HelperProbe | null>;
  helperInstalled: () => boolean;
  /**
   * Whether an assistant model stands behind the app. It may await: the route the built-in
   * agent uses reads the providers of the page Fournisseurs, whose keys live in the Keychain.
   */
  assistantConfigured: () => boolean | Promise<boolean>;
  now?: () => number;
  /** Where the report is written when it changes. No path, no write. */
  filePath?: string;
}

/** The words of a permission problem inside an error of the helper or of the voice chain. */
const PERMISSION_PATTERNS: ReadonlyArray<readonly [RegExp, ReadinessCheckId]> = Object.freeze([
  [/accessibilit/i, "accessibility"],
  [/screen\s*recording|screencapture|screen capture/i, "screen_recording"],
  [/\bmicrophone\b|\bmicro\b|\bmic\b/i, "microphone"],
  [/speech|recognition|reconnaissance/i, "speech_recognition"],
]);

/**
 * The id of the check for the missing permission named in an error of the helper: Accessibility,
 * Screen Recording, the microphone, the recognition. Null when the error names none (Task 7
 * reads it to say what and where, D8).
 */
export function permissionProblemOf(errorText: string): ReadinessCheckId | null {
  for (const [pattern, id] of PERMISSION_PATTERNS) {
    if (pattern.test(errorText)) return id;
  }
  return null;
}

/**
 * The combining marks are dropped: the sentence is read aloud, and the voice of today reads
 * unaccented texts (D8). Case, punctuation and apostrophes stay.
 */
export function stripSpokenAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** The sentence of a check as it is spoken, without accents. */
export function spokenReadinessSentence(id: ReadinessCheckId, lang: "fr" | "en"): string {
  return stripSpokenAccents(readinessSentence(id, lang));
}

/** The label of a check, for the doctor (D9). */
const LABELS: Readonly<Record<ReadinessCheckId, { fr: string; en: string }>> = Object.freeze({
  screen_recording: { fr: "Enregistrement de l'écran", en: "Screen Recording" },
  accessibility: { fr: "Accessibilité", en: "Accessibility" },
  microphone: { fr: "Micro", en: "Microphone" },
  speech_recognition: { fr: "Reconnaissance vocale", en: "Speech Recognition" },
  assistant_key: { fr: "Clé de l'assistant", en: "Assistant key" },
  helper: { fr: "Outil de contrôle de l'écran", en: "Screen control tool" },
  shell_link: { fr: "Liaison avec l'application", en: "Link with the app" },
  way_to_talk: { fr: "Moyen de parler", en: "Way to talk" },
});

/** Where a fix opens, in plain words, for the doctor. */
function fixPlace(fix: ReadinessFix, lang: "fr" | "en"): string {
  if (fix.kind === "system_settings") return fix.url;
  if (fix.kind === "assistant") return lang === "fr" ? "Console, onglet Fournisseurs" : "Console, tab Providers";
  if (fix.kind === "mac") return lang === "fr" ? "Console, onglet Mac" : "Console, tab Mac";
  return lang === "fr" ? "Console, onglet Voix" : "Console, tab Voice";
}

/**
 * The report in plain words, one line by check (the mark of its state, the sentence and the page
 * or the tab of each problem), then "Rien ne manque." or "N points à corriger." (D9). The doctor
 * prints it; no check line hides another.
 */
export function formatReadinessReport(report: ReadinessReport, lang: "fr" | "en"): string {
  const marks: Record<ReadinessCheck["state"], string> = { ok: "+", problem: "!", optional: "-" };
  const lines = report.checks.map((check) => {
    const label = LABELS[check.id][lang];
    if (check.state === "problem") {
      return `${marks.problem} ${label} : ${readinessSentence(check.id, lang)} (${fixPlace(check.fix, lang)})`;
    }
    if (check.state === "optional") {
      return `${marks.optional} ${label}${lang === "fr" ? " (sans objet)" : " (not needed)"}`;
    }
    return `${marks.ok} ${label} : ok`;
  });
  const problems = report.checks.filter((check) => check.state === "problem").length;
  const summary =
    problems === 0
      ? lang === "fr"
        ? "Rien ne manque."
        : "Nothing is missing."
      : lang === "fr"
        ? `${problems} points à corriger.`
        : `${problems} points to fix.`;
  return [...lines, summary].join("\n");
}

/**
 * The facts the report builds the checks from, gathered once per computation.
 */
interface Facts {
  computerUseEnabled: boolean;
  helper: HelperProbe | null;
  helperInstalled: boolean;
  assistantConfigured: boolean;
  shell: ShellReadiness | null;
}

export class ReadinessService {
  /** The last failure of a write, for the logs. A failure never throws. */
  lastError: string | null = null;
  /** The last report written to the file (or computed when there is no file). */
  private lastPublished: ReadinessReport | null = null;
  /** The report as it was last published: the routes read it to know whether it changed. */
  public get published(): ReadinessReport | null {
    return this.lastPublished;
  }
  private shell: ShellReadiness | null = null;
  private lastProbe: { at: number; value: HelperProbe | null } | null = null;
  private readonly now: () => number;

  constructor(private readonly options: ReadinessServiceOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  /** The shell posts what it knows. A stale post is kept: only its age decides. */
  public async setShell(readiness: ShellReadiness): Promise<void> {
    this.shell = {
      microphone: typeof readiness.microphone === "boolean" ? readiness.microphone : null,
      speechRecognition: typeof readiness.speechRecognition === "boolean" ? readiness.speechRecognition : null,
      hotkey: typeof readiness.hotkey === "boolean" ? readiness.hotkey : null,
      wakeWord: typeof readiness.wakeWord === "boolean" ? readiness.wakeWord : null,
      at: typeof readiness.at === "number" && Number.isFinite(readiness.at) ? readiness.at : this.now(),
    };
  }

  /**
   * Asks the helper again whatever the cache (before a voice request and before a Computer Use
   * run, D7), then gives the fresh report. Never throws: a probe that fails is no probe.
   */
  public async refresh(): Promise<ReadinessReport> {
    if (this.computerUseOn()) {
      await this.probeNow();
    }
    return this.computeAndPublish(await this.gatherFacts());
  }

  /**
   * The report as it stands: the helper is asked again at most once a minute, and never while
   * Computer Use is off.
   */
  public async report(): Promise<ReadinessReport> {
    if (this.computerUseOn() && !this.probeIsFresh()) {
      await this.probeNow();
    }
    return this.computeAndPublish(await this.gatherFacts());
  }

  /** The ids in a state of problem, from the last computed report. */
  public problems(): ReadinessCheckId[] {
    return this.lastPublished?.checks.filter((check) => check.state === "problem").map((check) => check.id) ?? [];
  }

  /** The sentences of the checks in a state of problem among `ids`, in the language of the console. */
  public sentencesFor(ids: ReadonlyArray<ReadinessCheckId>, lang: "fr" | "en"): string[] {
    const problem = new Set(this.problems());
    return ids.filter((id) => problem.has(id)).map((id) => readinessSentence(id, lang));
  }

  /** The sentences of those checks as they are spoken, without accents. */
  public spokenSentencesFor(ids: ReadonlyArray<ReadinessCheckId>, lang: "fr" | "en"): string[] {
    const problem = new Set(this.problems());
    return ids.filter((id) => problem.has(id)).map((id) => spokenReadinessSentence(id, lang));
  }

  private computerUseOn(): boolean {
    return this.options.getSettings().computerUseEnabled === true;
  }

  private probeIsFresh(): boolean {
    return this.lastProbe !== null && this.now() - this.lastProbe.at < PROBE_TTL_MS;
  }

  /** Asks the helper now; a throw or a null is kept as "cannot be asked". */
  private async probeNow(): Promise<void> {
    let value: HelperProbe | null = null;
    try {
      value = await this.options.probeHelper();
    } catch {
      value = null;
    }
    this.lastProbe = { at: this.now(), value };
  }

  private shellIsFresh(): boolean {
    return this.shell !== null && this.now() - this.shell.at <= SHELL_FRESH_MS;
  }

  /** The three values of a shell boolean: true is ok, false is a problem, null or no shell is optional. */
  private fromShell(value: boolean | null): ReadinessCheck["state"] {
    if (!this.shellIsFresh() || value === null) return "optional";
    return value ? "ok" : "problem";
  }

  private async gatherFacts(): Promise<Facts> {
    return {
      computerUseEnabled: this.computerUseOn(),
      // Without Computer Use the helper is never asked: the two checks are optional.
      helper: this.computerUseOn() ? (this.lastProbe?.value ?? null) : null,
      helperInstalled: this.options.helperInstalled(),
      // The key of the assistant may live in the Keychain of a provider: the answer may await.
      assistantConfigured: await this.options.assistantConfigured(),
      shell: this.shellIsFresh() ? this.shell : null,
    };
  }

  private buildCheck(id: ReadinessCheckId, state: ReadinessCheck["state"]): ReadinessCheck {
    const url = readinessSettingsUrl(id);
    if (url) return { id, state, fix: { kind: "system_settings", url } };
    const tab = readinessSettingsTab(id);
    if (tab === "providers") return { id, state, fix: { kind: "assistant" } };
    if (tab === "voice") return { id, state, fix: { kind: "voice" } };
    return { id, state, fix: { kind: "mac" } };
  }

  private buildReport(facts: Facts): ReadinessReport {
    const states: Record<ReadinessCheckId, ReadinessCheck["state"]> = {
      // From the helper: problem when false, ok when true, optional when Computer Use is off or
      // the helper answered null.
      screen_recording: facts.helper === null ? "optional" : facts.helper.screenRecording ? "ok" : "problem",
      accessibility: facts.helper === null ? "optional" : facts.helper.accessibility ? "ok" : "problem",
      // From the shell: optional without the shell.
      microphone: this.fromShell(facts.shell?.microphone ?? null),
      speech_recognition: this.fromShell(facts.shell?.speechRecognition ?? null),
      assistant_key: facts.assistantConfigured ? "ok" : "problem",
      helper: facts.helperInstalled ? "ok" : "problem",
      shell_link: facts.shell ? "ok" : "optional",
      // The hotkey is registered or the wake word is on.
      way_to_talk:
        facts.shell === null
          ? "optional"
          : facts.shell.hotkey === true || facts.shell.wakeWord === true
            ? "ok"
            : "problem",
    };
    const checks = READINESS_CHECK_IDS.map((id) => this.buildCheck(id, states[id]));
    return {
      checkedAt: new Date(this.now()).toISOString(),
      ok: checks.every((check) => check.state !== "problem"),
      checks,
      shell: facts.shell !== null,
    };
  }

  /** The identity of a report without its time: the file and the event follow the facts alone. */
  private stableKey(report: ReadinessReport): string {
    return JSON.stringify({ ok: report.ok, checks: report.checks, shell: report.shell });
  }

  /** Computes the report, writes it when it differs from the last one published, and gives it. */
  private computeAndPublish(facts: Facts): ReadinessReport {
    const report = this.buildReport(facts);
    const key = this.stableKey(report);
    if (this.lastPublished === null || this.stableKey(this.lastPublished) !== key) {
      this.write(report);
      this.lastPublished = report;
    }
    return report;
  }

  private write(report: ReadinessReport): void {
    const path = this.options.filePath;
    if (!path) return;
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
    }
  }
}
