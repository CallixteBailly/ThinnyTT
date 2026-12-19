/**
 * The motion of the console, in one place: three durations, one curve of arrival, and the helpers
 * that carry a number to its new value (The Motion Rule, in DESIGN.md).
 *
 * No duration goes over 200 ms. A script asks prefersReducedMotion() before it moves anything:
 * under Reduce Motion the state changes and only the movement is dropped.
 */
import { useEffect, useRef, useState } from "react";

/** The durations, in milliseconds: the tokens --motion-fast, --motion and --motion-slow of console.css. */
export const MOTION = { fast: 120, base: 160, slow: 200 } as const;

/** The curve of arrival: an exponential ease-out, quick to leave and still at the end. */
export const EASE_ARRIVE = "cubic-bezier(0.16, 1, 0.3, 1)";

/** The same curve as a function of a progress from 0 to 1. */
export const easeOutExpo = (progress: number): number =>
  progress >= 1 ? 1 : 1 - Math.pow(2, -10 * progress);

/** `from` to `to` along `ease`, clamped: a value never runs past its target. */
export function interpolate(
  progress: number,
  from: number,
  to: number,
  ease: (progress: number) => number = easeOutExpo,
): number {
  return from + (to - from) * ease(Math.min(1, Math.max(0, progress)));
}

/** Whether the Mac asks for less movement. Safe where there is no window (a server render). */
export function prefersReducedMotion(view: Window | undefined = globalThis.window): boolean {
  return Boolean(view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** Whether an element can be moved by a script in this window (not in a server render). */
export function canAnimate(view: Window | undefined = globalThis.window): boolean {
  return Boolean(view) && typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
}

interface Tween {
  startedAt: number;
  duration: number;
  from: number;
  to: number;
  onUpdate: (value: number) => void;
  onDone?: () => void;
}

const running = new Set<Tween>();
let frame = 0;

/** One clock for every tween: a single loop of requestAnimationFrame, open only while one runs. */
function tick(now: number): void {
  const view = globalThis.window;
  frame = 0;
  if (!view) {
    running.clear();
    return;
  }
  for (const tween of [...running]) {
    const progress = (now - tween.startedAt) / tween.duration;
    if (progress >= 1) {
      running.delete(tween);
      tween.onUpdate(tween.to);
      tween.onDone?.();
    } else {
      tween.onUpdate(interpolate(progress, tween.from, tween.to));
    }
  }
  if (running.size > 0) frame = view.requestAnimationFrame(tick);
}

/**
 * Carries a number from `from` to `to` in `duration` ms along the curve of arrival. The value is
 * read from the clock at each frame, never accumulated, so a dropped frame shortens nothing.
 * Returns what stops it. Where there is no window it settles at once.
 */
export function tweenValue(options: Omit<Tween, "startedAt">): () => void {
  const view = globalThis.window;
  const settle = () => {
    options.onUpdate(options.to);
    options.onDone?.();
  };
  if (!view || typeof view.requestAnimationFrame !== "function" || options.duration <= 0 || options.from === options.to) {
    settle();
    return () => {};
  }
  const tween: Tween = { ...options, startedAt: view.performance.now() };
  running.add(tween);
  if (!frame) frame = view.requestAnimationFrame(tick);
  return () => {
    running.delete(tween);
  };
}

/**
 * A number that goes to its new value in `duration` ms, from the value it shows now: a change
 * during the roll starts from where the roll is, never from the value before. Null stays null.
 * A server render shows the target.
 */
export function useTweenedNumber(target: number | null, duration: number = MOTION.base): number | null {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);

  useEffect(() => {
    const from = shownRef.current;
    // A page nobody sees (a window hidden) has no frame to roll on: it shows the target at once.
    const unseen = globalThis.document?.visibilityState === "hidden";
    if (target === null || from === null || from === target || prefersReducedMotion() || unseen) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    return tweenValue({
      from,
      to: target,
      duration,
      onUpdate: (value) => {
        shownRef.current = value;
        setShown(value);
      },
    });
  }, [target, duration]);

  return shown;
}
