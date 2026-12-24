import { useMemo, useSyncExternalStore } from "react";
import { AVATAR_BLINK_SOONEST, AVATAR_BLINK_SPREAD, AVATAR_IDLE_SOONEST, AVATAR_IDLE_SPREAD } from "@thinnytt/shared";
import { prefersReducedMotion } from "./motion";

/**
 * The life of the chibis of the console, on one clock: they blink together and, left at rest, play
 * one of their idle clips at the same moment, so a character shown in several places moves as one.
 * The shell keeps the same rhythm for the chibi of the desktop (SlimeCanvasView.m): a blink every
 * 3.5 to 6 seconds, an idle clip every 14 to 30 seconds.
 *
 * A timer runs only while a chibi is shown and the page is seen. Under Reduce Motion nothing is
 * scheduled. A store rather than a context: a chibi reads it where it stands, without a provider.
 */

export interface ChibiLife {
  /** When the last blink started, in milliseconds on the clock of the page; null before the first. */
  readonly blinkAt: number | null;
  /** When the last idle clip was called for, in milliseconds on the clock of the page; null before the first. */
  readonly idleAt: number | null;
}

const AT_REST: ChibiLife = { blinkAt: null, idleAt: null };

const listeners = new Set<() => void>();
let life: ChibiLife = AT_REST;
let timer: number | null = null;
let nextBlink = 0;
let nextIdle = 0;
let watching = false;

/** The spread of an interval, in milliseconds. */
const soonest = (spread: number): number => 1000 * spread;

function clearTimer(): void {
  if (timer !== null) {
    globalThis.window?.clearTimeout(timer);
    timer = null;
  }
}

/** Arms the one timer of the clock for what comes next, or stands it down when nothing is shown. */
function schedule(): void {
  const view = globalThis.window;
  if (!view) return;
  clearTimer();
  if (listeners.size === 0 || prefersReducedMotion(view) || view.document?.visibilityState === "hidden") return;
  const now = view.performance.now();
  // The moment of the next blink and of the next clip is drawn at random within the interval of the shell.
  if (nextBlink <= now) nextBlink = now + 1000 * AVATAR_BLINK_SOONEST + Math.random() * soonest(AVATAR_BLINK_SPREAD);
  if (nextIdle <= now) nextIdle = now + 1000 * AVATAR_IDLE_SOONEST + Math.random() * soonest(AVATAR_IDLE_SPREAD);
  timer = view.setTimeout(fire, Math.max(16, Math.min(nextBlink, nextIdle) - now));
}

function fire(): void {
  timer = null;
  const view = globalThis.window;
  if (!view || prefersReducedMotion(view)) return;
  const now = view.performance.now();
  let blinkAt = life.blinkAt;
  let idleAt = life.idleAt;
  if (now >= nextBlink) {
    blinkAt = now;
    nextBlink = now + 1000 * AVATAR_BLINK_SOONEST + Math.random() * soonest(AVATAR_BLINK_SPREAD);
  }
  if (now >= nextIdle) {
    idleAt = now;
    nextIdle = now + 1000 * AVATAR_IDLE_SOONEST + Math.random() * soonest(AVATAR_IDLE_SPREAD);
  }
  if (blinkAt !== life.blinkAt || idleAt !== life.idleAt) {
    life = { blinkAt, idleAt };
    for (const listener of [...listeners]) listener();
  }
  schedule();
}

function onMotionChange(): void {
  // The Mac asked for less movement, or allowed it again: the next blink and clip are free to come.
  nextBlink = 0;
  nextIdle = 0;
  schedule();
}

function watch(): void {
  if (watching || !globalThis.window) return;
  watching = true;
  globalThis.document?.addEventListener("visibilitychange", schedule);
  globalThis.window.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener?.("change", onMotionChange);
}

function unwatch(): void {
  if (!watching) return;
  watching = false;
  globalThis.document?.removeEventListener("visibilitychange", schedule);
  globalThis.window?.matchMedia?.("(prefers-reduced-motion: reduce)").removeEventListener?.("change", onMotionChange);
}

/** What a chibi reads: it joins the clock while it is shown and leaves it when it goes. */
export function subscribeChibiLife(listener: () => void): () => void {
  listeners.add(listener);
  watch();
  schedule();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimer();
      unwatch();
    }
  };
}

export const readChibiLife = (): ChibiLife => life;
export const readChibiLifeAtRest = (): ChibiLife => AT_REST;

const subscribeToNothing = (): (() => void) => () => undefined;

/**
 * The clock as a chibi reads it. A chibi that lives joins it; one that only fills an empty state
 * reads it without joining, so it keeps no timer awake.
 */
export function useChibiLife(lives: boolean): ChibiLife {
  const subscribe = useMemo(() => (lives ? subscribeChibiLife : subscribeToNothing), [lives]);
  return useSyncExternalStore(subscribe, readChibiLife, readChibiLifeAtRest);
}
