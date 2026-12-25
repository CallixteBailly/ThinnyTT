/**
 * The runner of the spoken shortcuts: the match of the order becomes one Computer Use action,
 * asked of the service directly. It never goes through `executeTool`, whose guard against a model
 * repeating a call would block an owner who says "descends" five times (D3). The owner rules still
 * hold, evaluated on the server with the tool name of the mapped action; a rule that asks before
 * acting is satisfied by the order itself, so "confirm" goes on. Nothing here touches the thread:
 * the caller keeps the exchange, so an order that depends on a context that is absent (a stop with
 * no run in progress, an encore with no recent scroll) can go on to the model unchanged.
 */
import type {
  ComputerUseActionRequest,
  ComputerUseActionResult,
  ComputerUseInkEvent,
  ComputerUseMode,
  AssistantActionResult,
} from "@thinnytt/shared";
import type { LocalCommandKind, LocalCommandMatch, LocalScrollAmount } from "@thinnytt/shared";
import type { ComputerUseService } from "./computer-use";
import type { PolicyDecision } from "./policy-guard";

export interface LocalCommandDeps {
  computerUse: Pick<ComputerUseService, "executeAction" | "cancelRun" | "isRunning" | "pointerLocation">;
  /** The owner rules, read on the server. */
  policy: (toolName: string, args: Record<string, unknown>) => PolicyDecision;
  now?: () => number;
  /** D12: what clear_ink and a mode change ask the shell to erase. */
  onInk?: (event: ComputerUseInkEvent) => void;
  /** D10, D20: the mode of Computer Use, read at each order. */
  mode?: () => ComputerUseMode;
  /** D20: the shortcuts mode_guide, mode_dry_run and mode_live patch the settings. */
  setComputerUseMode?: (mode: ComputerUseMode) => void;
}

export interface LocalCommandOutcome {
  ok: boolean;
  /** What the thread keeps. */
  replyText: string;
  /** Said aloud only when the shortcut failed or was blocked. */
  speechText: string;
  action: AssistantActionResult;
}

/** The shortcut a Computer Use tool stands for, with the fields the owner rules may read. */
interface ActionPlan {
  toolName: "computer_scroll" | "computer_key" | "computer_open_app" | "computer_click";
  request: ComputerUseActionRequest;
  /** What the order carried, as the tool call of the same action would. */
  args: Record<string, unknown>;
  reply: { fr: string; en: string };
}

/** What the rules let through: the answer of the action, or the outcome of a refusal. */
type Authorized = { refusal: LocalCommandOutcome } | { result: ComputerUseActionResult };

/** How long "encore" still repeats the last scroll (D6). */
const SCROLL_REPEAT_MS = 15_000;

/**
 * How far a scroll goes, from the amount the order named (D5): a bare order is -8, "un peu" -3 and
 * "beaucoup" -30. A scroll up carries the same distance the other way.
 */
const SCROLL_DY: Record<LocalScrollAmount, number> = { default: -8, little: -3, lot: -30 };

const SCROLL_AMOUNT_WORDS: Record<LocalScrollAmount, { fr: string; en: string }> = {
  default: { fr: "", en: "" },
  little: { fr: " un peu", en: " a bit" },
  lot: { fr: " beaucoup", en: " a lot" },
};

const ARROW_WORDS: Record<string, { fr: string; en: string }> = {
  up: { fr: "haut", en: "up" },
  down: { fr: "bas", en: "down" },
  left: { fr: "gauche", en: "left" },
  right: { fr: "droite", en: "right" },
};

/** The shortcuts that are one key press, with the combo of D5 and the words of the reply. */
const KEY_PLANS: Partial<Record<LocalCommandKind, { combo: string; fr: string; en: string }>> = {
  scroll_top: { combo: "home", fr: "Tout en haut.", en: "Top of the page." },
  scroll_bottom: { combo: "end", fr: "Tout en bas.", en: "Bottom of the page." },
  next_tab: { combo: "ctrl+tab", fr: "Onglet suivant.", en: "Next tab." },
  previous_tab: { combo: "ctrl+shift+tab", fr: "Onglet précédent.", en: "Previous tab." },
  new_tab: { combo: "cmd+t", fr: "Nouvel onglet.", en: "New tab." },
  reopen_tab: { combo: "cmd+shift+t", fr: "Onglet rouvert.", en: "Tab reopened." },
  last_tab: { combo: "cmd+9", fr: "Dernier onglet.", en: "Last tab." },
  back: { combo: "cmd+[", fr: "Retour.", en: "Back." },
  forward: { combo: "cmd+]", fr: "En avant.", en: "Forward." },
  address_bar: { combo: "cmd+l", fr: "Barre d'adresse.", en: "Address bar." },
  find_in_page: { combo: "cmd+f", fr: "Recherche dans la page.", en: "Find in page." },
  reload: { combo: "cmd+r", fr: "Rechargé.", en: "Reloaded." },
  zoom_in: { combo: "cmd+=", fr: "Zoom avant.", en: "Zoom in." },
  zoom_out: { combo: "cmd+-", fr: "Zoom arrière.", en: "Zoom out." },
  zoom_reset: { combo: "cmd+0", fr: "Zoom normal.", en: "Zoom reset." },
  copy: { combo: "cmd+c", fr: "Copié.", en: "Copied." },
  paste: { combo: "cmd+v", fr: "Collé.", en: "Pasted." },
  select_all: { combo: "cmd+a", fr: "Tout sélectionné.", en: "Selected all." },
  save: { combo: "cmd+s", fr: "Enregistré.", en: "Saved." },
  enter: { combo: "return", fr: "Entrée.", en: "Enter." },
  escape: { combo: "escape", fr: "Échappé.", en: "Escape." },
  page_down: { combo: "pagedown", fr: "Page suivante.", en: "Page down." },
  page_up: { combo: "pageup", fr: "Page précédente.", en: "Page up." },
  // D20: the shortcuts of macOS. The combos follow the format the helper reads for `key`: the
  // modifiers joined by "+", the main key last ("ctrl+cmd+f", "cmd+`").
  fullscreen: { combo: "ctrl+cmd+f", fr: "Plein écran.", en: "Full screen." },
  next_space: { combo: "ctrl+right", fr: "Bureau suivant.", en: "Next space." },
  previous_space: { combo: "ctrl+left", fr: "Bureau précédent.", en: "Previous space." },
  mission_control: { combo: "ctrl+up", fr: "Mission control.", en: "Mission control." },
  show_desktop: { combo: "f11", fr: "Bureau affiché.", en: "Desktop shown." },
  next_window: { combo: "cmd+`", fr: "Fenêtre suivante.", en: "Next window." },
  minimize: { combo: "cmd+m", fr: "Réduite.", en: "Minimized." },
  cut: { combo: "cmd+x", fr: "Coupé.", en: "Cut." },
  new_window: { combo: "cmd+n", fr: "Nouvelle fenêtre.", en: "New window." },
};

/** What a mode shortcut sets (D20), and the sentence it says. */
const MODE_PLANS: Partial<Record<LocalCommandKind, { mode: ComputerUseMode; fr: string; en: string }>> = {
  mode_guide: { mode: "guide", fr: "Mode guide : je montre sans agir.", en: "Guide mode: I show without acting." },
  mode_dry_run: { mode: "dry_run", fr: "Mode essai : je montre la cible sans agir.", en: "Dry run: I show the target without acting." },
  mode_live: { mode: "live", fr: "Mode normal : j'agis.", en: "Live mode: I act." },
};

/**
 * The shortcuts that run in every mode (D10): the stop, the erase of the marks and the three
 * that change the mode, which are the way out of guide.
 */
const MODE_PROOF_KINDS = new Set<LocalCommandKind>(["stop", "clear_ink", "mode_guide", "mode_dry_run", "mode_live"]);

export class LocalCommandRunner {
  private readonly computerUse: LocalCommandDeps["computerUse"];
  private readonly policy: LocalCommandDeps["policy"];
  private readonly now: () => number;
  private readonly onInk: ((event: ComputerUseInkEvent) => void) | null;
  private readonly mode: (() => ComputerUseMode) | null;
  private readonly setComputerUseMode: ((mode: ComputerUseMode) => void) | null;
  /** The last scroll the owner asked for, so "encore" repeats it (D6). */
  private lastScroll: { dy: number; at: number } | null = null;

  constructor(deps: LocalCommandDeps) {
    this.computerUse = deps.computerUse;
    this.policy = deps.policy;
    this.now = deps.now ?? Date.now;
    this.onInk = deps.onInk ?? null;
    this.mode = deps.mode ?? null;
    this.setComputerUseMode = deps.setComputerUseMode ?? null;
  }

  /** D12: the event that erases every mark on the screen. */
  private clearInk(): void {
    this.onInk?.({ shapes: [], ttlMs: 0, clearAll: true });
  }

  /**
   * Runs the shortcut and says what it did. Null when the order depends on a context that is
   * absent: a stop with no run in progress, an encore with no scroll of the last fifteen seconds.
   */
  public async run(match: LocalCommandMatch, language: "fr" | "en"): Promise<LocalCommandOutcome | null> {
    const fr = language !== "en";
    if (match.kind === "stop") {
      // D6: a stop cancels the run in progress; without one the order goes on to the model, which
      // may have a mission of its own to stop. cancelRun is asked only of a batch that runs.
      if (!this.computerUse.isRunning()) return null;
      this.computerUse.cancelRun();
      return this.done(fr ? "C'est arrêté." : "It's stopped.");
    }
    // D10: in guide, a shortcut that acts is refused with one spoken sentence. The stop, the
    // erase of the marks and the three mode shortcuts (below) run in every mode: they are the
    // way out of guide.
    if (this.mode?.() === "guide" && !MODE_PROOF_KINDS.has(match.kind)) {
      const text = fr
        ? "Mode guide : je montre sans agir. Dis mode normal pour agir."
        : "Guide mode: I only show. Say live mode to let me act.";
      return {
        ok: false,
        replyText: text,
        speechText: text,
        action: { tool: "local_command", ok: false, summary: "guide_mode" },
      };
    }
    if (match.kind === "clear_ink") {
      // D12: the marks are erased on the screen, and the helper is never called for it.
      this.clearInk();
      const text = fr ? "L'écran est effacé." : "The screen is cleared.";
      return { ok: true, replyText: text, speechText: text, action: { tool: "local_command", ok: true, summary: text } };
    }
    const modePlan = MODE_PLANS[match.kind];
    if (modePlan) {
      // D20: a mode is the word of the owner: the settings are patched, the marks are erased and
      // the mode is said.
      this.setComputerUseMode?.(modePlan.mode);
      this.clearInk();
      const text = fr ? modePlan.fr : modePlan.en;
      return { ok: true, replyText: text, speechText: text, action: { tool: "local_command", ok: true, summary: text } };
    }
    if (match.kind === "scroll_more") {
      const last = this.lastScroll;
      if (!last || this.now() - last.at > SCROLL_REPEAT_MS) return null;
      return this.runScroll(last.dy, fr);
    }
    if (match.kind === "click" || match.kind === "double_click" || match.kind === "right_click") {
      return this.runClick(match, fr);
    }

    const plan = this.plan(match, fr);
    if (!plan) return null;
    const gate = await this.authorized(plan, fr);
    if ("refusal" in gate) return gate.refusal;
    if (plan.toolName === "computer_scroll" && gate.result.ok) {
      const dy = typeof plan.request.dy === "number" ? plan.request.dy : SCROLL_DY.default;
      this.lastScroll = { dy, at: this.now() };
    }
    return this.outcomeOf(plan, gate.result, fr);
  }

  /** The action of the mapped kind, or null for a kind nothing maps to. */
  private plan(match: LocalCommandMatch, fr: boolean): ActionPlan | null {
    const key = KEY_PLANS[match.kind];
    if (key) {
      return { toolName: "computer_key", request: { action: "key", combo: key.combo }, args: { combo: key.combo }, reply: key };
    }
    switch (match.kind) {
      case "scroll_down":
      case "scroll_up": {
        const amount = match.amount ?? "default";
        const down = match.kind === "scroll_down";
        const dy = down ? SCROLL_DY[amount] : -SCROLL_DY[amount];
        const words = SCROLL_AMOUNT_WORDS[amount];
        return {
          toolName: "computer_scroll",
          request: { action: "scroll", dy },
          args: { dy },
          reply: down
            ? { fr: `Je descends${words.fr}.`, en: `Scrolling down${words.en}.` }
            : { fr: `Je monte${words.fr}.`, en: `Scrolling up${words.en}.` },
        };
      }
      case "tab_number": {
        const combo = `cmd+${match.number ?? 9}`;
        return {
          toolName: "computer_key",
          request: { action: "key", combo },
          args: { combo },
          reply: { fr: `Onglet ${match.number ?? 9}.`, en: `Tab ${match.number ?? 9}.` },
        };
      }
      case "arrow": {
        const direction = match.direction ?? "down";
        const words = ARROW_WORDS[direction] ?? ARROW_WORDS.down!;
        return {
          toolName: "computer_key",
          request: { action: "key", combo: direction },
          args: { combo: direction },
          reply: { fr: `Flèche ${words.fr}.`, en: `Arrow ${words.en}.` },
        };
      }
      case "open_app": {
        const app = match.app ?? "";
        if (!app) return null;
        return {
          toolName: "computer_open_app",
          request: { action: "open_app", app },
          args: { app },
          reply: { fr: `${app} ouvert.`, en: `${app} opened.` },
        };
      }
      case "switch_app": {
        // R11: a switch that names an app brings that app forward, exactly as open_app does; the
        // bare order presses cmd+tab.
        const app = match.app;
        if (app) {
          return {
            toolName: "computer_open_app",
            request: { action: "open_app", app },
            args: { app },
            reply: { fr: `Passé à ${app}.`, en: `Switched to ${app}.` },
          };
        }
        return {
          toolName: "computer_key",
          request: { action: "key", combo: "cmd+tab" },
          args: { combo: "cmd+tab" },
          reply: { fr: "Changement d'application.", en: "Switched apps." },
        };
      }
      default:
        // stop, scroll_more, the clicks, clear_ink and the mode shortcuts were settled before the
        // plan; nothing else is left.
        return null;
    }
  }

  /**
   * The click at the pointer, read first (D5): no pointer, the outcome is a failure. `clicks: 2`
   * for a double click, `button: "right"` for a right click.
   */
  private async runClick(match: LocalCommandMatch, fr: boolean): Promise<LocalCommandOutcome | null> {
    const pointer = await this.computerUse.pointerLocation();
    if (!pointer) {
      const text = fr
        ? "Je ne vois pas où est le pointeur, je ne peux pas cliquer."
        : "I cannot see where the pointer is, so I cannot click.";
      return { ok: false, replyText: text, speechText: text, action: { tool: "local_command", ok: false, summary: "pointer unknown" } };
    }
    const request: ComputerUseActionRequest = { action: "click", x: pointer.x, y: pointer.y };
    const args: Record<string, unknown> = { x: pointer.x, y: pointer.y };
    let reply: { fr: string; en: string };
    if (match.kind === "double_click") {
      request.clicks = 2;
      args.clicks = 2;
      reply = { fr: "Double-clic.", en: "Double click." };
    } else if (match.kind === "right_click") {
      request.button = "right";
      args.button = "right";
      reply = { fr: "Clic droit.", en: "Right click." };
    } else {
      reply = { fr: "Cliqué.", en: "Clicked." };
    }
    const plan: ActionPlan = { toolName: "computer_click", request, args, reply };
    const gate = await this.authorized(plan, fr);
    if ("refusal" in gate) return gate.refusal;
    return this.outcomeOf(plan, gate.result, fr);
  }

  /** The scroll of an encore, which repeats the distance of the last scroll (D6). */
  private async runScroll(dy: number, fr: boolean): Promise<LocalCommandOutcome> {
    const plan: ActionPlan = {
      toolName: "computer_scroll",
      request: { action: "scroll", dy },
      args: { dy },
      reply: { fr: dy < 0 ? "Je descends." : "Je monte.", en: dy < 0 ? "Scrolling down." : "Scrolling up." },
    };
    const gate = await this.authorized(plan, fr);
    if ("refusal" in gate) return gate.refusal;
    if (gate.result.ok) this.lastScroll = { dy, at: this.now() };
    return this.outcomeOf(plan, gate.result, fr);
  }

  /**
   * The owner rules, with the tool name of the mapped action: a hard prohibition refuses the
   * shortcut, and a rule that asks before acting is satisfied by the order itself (D3), so
   * "confirm" goes on.
   */
  private async authorized(plan: ActionPlan, fr: boolean): Promise<Authorized> {
    const decision = this.policy(plan.toolName, plan.args);
    if (decision.decision === "deny") {
      const text = fr ? "Cette action est bloquée par tes règles." : "This action is blocked by your rules.";
      return {
        refusal: {
          ok: false,
          replyText: text,
          speechText: text,
          action: { tool: "local_command", ok: false, summary: decision.reason },
        },
      };
    }
    return { result: await this.computerUse.executeAction(plan.request) };
  }

  /** What a shortcut that went through says, from what the action answered. */
  private outcomeOf(plan: ActionPlan, result: ComputerUseActionResult, fr: boolean): LocalCommandOutcome {
    if (result.ok) {
      let reply = fr ? plan.reply.fr : plan.reply.en;
      // A shortcut that changed nothing on screen still succeeded: said in the thread, never aloud.
      if (result.visibleChange === false) {
        reply += fr ? " Rien n'a changé à l'écran." : " Nothing changed on screen.";
      }
      return this.done(reply);
    }
    const reason = result.error ?? "the action failed";
    // Computer Use switched off in the settings: the refusal is said plainly (D3).
    const disabled = /disabled in settings/i.test(reason);
    const speech = disabled
      ? fr
        ? "Computer Use est désactivé dans les réglages."
        : "Computer Use is disabled in Settings."
      : // Aloud, the sentence of the reply alone: the English of the helper is not read.
        fr
        ? "Je n'ai pas pu."
        : "I could not do it.";
    return {
      ok: false,
      // The thread keeps its text with the reason.
      replyText: disabled ? speech : fr ? `Je n'ai pas pu : ${reason}` : `I could not do it: ${reason}`,
      speechText: speech,
      action: { tool: "local_command", ok: false, summary: reason },
    };
  }

  private done(replyText: string): LocalCommandOutcome {
    return {
      ok: true,
      replyText,
      speechText: "",
      action: { tool: "local_command", ok: true, summary: replyText },
    };
  }
}
