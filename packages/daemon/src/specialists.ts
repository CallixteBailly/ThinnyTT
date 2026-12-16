/**
 * The specialists of the daemon: a record per line of work. An order is routed to the specialist
 * whose triggers it holds; when none answers it, one is written on the spot, by the model of the
 * assistant when there is one, else by the words of the order alone. A specialist at rest is a
 * row: nothing runs for it. The orchestrator invokes it by briefing an order with it.
 */
import type { SpecialistAgent } from "@thinnytt/shared";
import type { ThinnyDatabase } from "./db";
import type { SkillCandidate } from "./skill-base";
import { routeOrder } from "./specialist-match";
import {
  lexicalSpecialist,
  SPECIALIST_DESIGN_TIMEOUT_MS,
  slugOf,
  triggersOf,
  type SpecialistDesign,
} from "./specialist-design";

/** Specialists kept awake: beyond it, those invoked least recently are forgotten. */
export const SPECIALISTS_LIVE_MAX = 200;

/** Writes the profile of a specialist from an order and the skills preselected for it; null when it could not. */
export type SpecialistDesigner = (
  order: string,
  candidates: readonly SkillCandidate[],
) => Promise<SpecialistDesign | null>;

export interface SpecialistRegistryOptions {
  now?: () => number;
  /** How long the writing of a profile may take before the words of the order write it alone. */
  designTimeoutMs?: number;
  liveMax?: number;
}

export interface RoutedSpecialist {
  specialist: SpecialistAgent;
  /** True when the specialist was written for this order. */
  created: boolean;
  /** True when a model wrote the profile; false when the words of the order alone did, or when it existed. */
  designed: boolean;
}

export class SpecialistRegistry {
  /** Asks a model to write a profile. The daemon sets it; without it the words of the order alone write it. */
  public designer: SpecialistDesigner | null = null;
  private readonly db: ThinnyDatabase;
  private readonly now: () => number;
  private readonly designTimeoutMs: number;
  private readonly liveMax: number;

  constructor(db: ThinnyDatabase, options: SpecialistRegistryOptions = {}) {
    this.db = db;
    this.now = options.now ?? (() => Date.now());
    this.designTimeoutMs = options.designTimeoutMs ?? SPECIALIST_DESIGN_TIMEOUT_MS;
    this.liveMax = options.liveMax ?? SPECIALISTS_LIVE_MAX;
  }

  /** The specialists, the most recently invoked first; the forgotten ones only when asked for. */
  public list(includeRetired = false): SpecialistAgent[] {
    return this.db.listSpecialists(includeRetired);
  }

  /** The specialist whose line of work an order belongs to, or null when none answers it. */
  public route(order: string): SpecialistAgent | null {
    return routeOrder(order, this.db.listSpecialists())?.specialist ?? null;
  }

  /**
   * The specialist an order is handed to: the one that answers it, else one written for its line
   * of work. Never throws for want of a model: without one, when it fails, or when it answers
   * nothing usable in time, the words of the order alone write a plain profile.
   */
  public async resolve(order: string, candidates: readonly SkillCandidate[]): Promise<RoutedSpecialist> {
    const found = this.route(order);
    if (found) return { specialist: found, created: false, designed: false };

    const written = await this.askDesigner(order, candidates);
    const design = written ?? lexicalSpecialist(order, candidates);
    const slug = slugOf(design.name);
    // The same line of work was met before: its specialist is invoked again, forgotten or not.
    const known = this.db.findSpecialistBySlug(slug);
    if (known) return { specialist: known, created: false, designed: written !== null };

    const at = new Date(this.now()).toISOString();
    let specialist: SpecialistAgent;
    try {
      specialist = this.db.createSpecialist({
        slug,
        name: design.name,
        domain: design.domain,
        mission: design.mission,
        instructions: design.instructions,
        triggers: triggersOf(design, order),
        skills: design.skills,
        runtime: null,
        model: "",
        tier: design.tier,
        createdFrom: order.slice(0, 200),
        createdAt: at,
      });
    } catch {
      // Two orders of one new line of work arriving together: the first wrote the specialist.
      const raced = this.db.findSpecialistBySlug(slug);
      if (!raced) throw new Error("The specialist could not be written");
      return { specialist: raced, created: false, designed: written !== null };
    }
    this.db.retireSpecialistsBeyond(this.liveMax, at);
    return { specialist, created: true, designed: written !== null };
  }

  /** The profile a model writes, or null when there is none, when it fails, or when it answers too late. */
  private async askDesigner(
    order: string,
    candidates: readonly SkillCandidate[],
  ): Promise<SpecialistDesign | null> {
    const designer = this.designer;
    if (!designer) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), this.designTimeoutMs);
    });
    try {
      const answered = designer(order, candidates).catch(() => null);
      return await Promise.race([answered, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
