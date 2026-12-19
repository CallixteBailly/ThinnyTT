/**
 * The motion of elements: the choice that glides to its place, the state dot that announces its
 * change, and the board whose rows travel, arrive, leave and shift (The Motion Rule, in DESIGN.md).
 *
 * Every move is a transform, an opacity, or the height of a copy of a row: no row of the page is
 * animated by a layout property. Each one is read from the clock, so it can be stopped or sent to
 * a new target from where it is. Under Reduce Motion the state changes and nothing moves.
 */
import { useLayoutEffect, useRef, type RefObject } from "react";
import { EASE_ARRIVE, MOTION, canAnimate, prefersReducedMotion } from "./motion";

/** A box in the coordinates of the element that contains it (its padding box). */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const boxOf = (element: HTMLElement, scope: HTMLElement): Box => {
  const rect = element.getBoundingClientRect();
  const origin = scope.getBoundingClientRect();
  // A copy is placed in the content of its group, so a group that scrolls counts its scroll:
  // the column of the settings, alone, scrolls.
  return {
    left: rect.left - origin.left - scope.clientLeft + scope.scrollLeft,
    top: rect.top - origin.top - scope.clientTop + scope.scrollTop,
    width: rect.width,
    height: rect.height,
  };
};

/** Whether an element should be moved by a script now: a window that can, and a Mac that does not ask for less. */
const moves = (): boolean => canAnimate() && !prefersReducedMotion();

/* ---- The choice that glides ---- */

/** The groups whose active child carries the active colour: a segment and the two rows of tabs.
 *  The switch of the workspace is left out on purpose: it changes the whole page at once, so
 *  nothing would be seen of a glide. */
const SLIDE_GROUPS = ".seg, .settings-tabs, .ptabs";

interface Paint {
  background: string;
  radius: string;
}

interface Lifted extends Paint {
  group: HTMLElement;
  choice: HTMLElement;
  from: Box;
  /** The moment of the click. */
  at: number;
}

/** How long a page may take to follow the click on one of its choices. A choice the daemon keeps
 *  comes back after a round trip of about twenty milliseconds: past the frame after the click,
 *  where the copy would otherwise give up. Nothing is seen of the wait: the copy has the colour
 *  and the place of the choice it stands on. */
const FOLLOW = MOTION.slow;

/** Whether a click still waits for its page: `followed` says that the choice is active now,
 *  `waited` is the time since the click. */
export const awaitingPage = (followed: boolean, waited: number): boolean => !followed && waited < FOLLOW;

const ghostOf = (group: HTMLElement): HTMLElement | null =>
  group.querySelector<HTMLElement>(":scope > .slide-ghost");

function drawGhost(doc: Document, paint: Paint): HTMLElement {
  const ghost = doc.createElement("span");
  ghost.className = "slide-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.background = paint.background;
  ghost.style.borderRadius = paint.radius;
  return ghost;
}

/**
 * Makes the active choice of a segment, a switch or a row of tabs glide to the next one. At the
 * click the active child is measured and a copy of its colour stands on it; when the new choice
 * is active (at once, or once its page has followed the click), the copy travels to it, and the
 * new active child shows its colour again only under the copy. A click during a slide sends the
 * copy from where it is.
 * Returns what removes the listener.
 */
export function installActiveSlide(doc: Document): () => void {
  const view = doc.defaultView;
  if (!view) return () => {};
  const paints = new WeakMap<HTMLElement, Paint>();
  const slides = new WeakMap<HTMLElement, Animation>();
  const timers = new WeakMap<HTMLElement, number>();
  let lifted: Lifted | null = null;

  /** The active child takes its colour back under the copy, which leaves once the colour is there. */
  const end = (group: HTMLElement) => {
    const ghost = ghostOf(group);
    group.classList.remove("is-sliding");
    slides.delete(group);
    if (ghost) timers.set(group, view.setTimeout(() => ghost.remove(), MOTION.base));
  };

  const settle = (start: Lifted) => {
    // A click that came since sends the copy from where it is: this one has nothing left to do.
    if (lifted !== start) return;
    const { group, choice } = start;
    const ghost = ghostOf(group);
    const followed = !!ghost && choice.classList.contains("is-on");
    if (awaitingPage(followed, view.performance.now() - start.at)) {
      view.requestAnimationFrame(() => settle(start));
      return;
    }
    lifted = null;
    // A click the page did not follow leaves nothing behind.
    if (!followed || !ghost) {
      end(group);
      return;
    }
    const to = boxOf(choice, group);
    if (to.width === 0 || to.height === 0) {
      end(group);
      return;
    }
    ghost.style.transformOrigin = to.left >= start.from.left ? "right center" : "left center";
    ghost.style.left = `${to.left}px`;
    ghost.style.top = `${to.top}px`;
    ghost.style.width = `${to.width}px`;
    ghost.style.height = `${to.height}px`;
    const animation = ghost.animate(
      [
        {
          transform: `translate(${start.from.left - to.left}px, ${start.from.top - to.top}px) scale(${start.from.width / to.width}, ${start.from.height / to.height})`,
        },
        { transform: "none" },
      ],
      { duration: MOTION.base, easing: EASE_ARRIVE },
    );
    slides.set(group, animation);
    animation.onfinish = () => end(group);
  };

  const onClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element) || !moves()) return;
    const group = target.closest(SLIDE_GROUPS);
    const choice = target.closest("button");
    if (!(group instanceof HTMLElement) || !choice) return;
    const active = group.querySelector<HTMLElement>(":scope > .is-on");
    if (!active || choice === active) return;

    // Under a slide under way the active child shows no colour: the one of the group is kept.
    const flying = ghostOf(group);
    const style = view.getComputedStyle(active);
    const paint: Paint = (flying ? paints.get(group) : undefined) ?? {
      background: style.backgroundColor,
      radius: style.borderRadius,
    };
    paints.set(group, paint);
    view.clearTimeout(timers.get(group));

    const from = flying ? boxOf(flying, group) : boxOf(active, group);
    slides.get(group)?.cancel();
    const ghost = flying ?? drawGhost(doc, paint);
    const next: Lifted = { group, choice, from, at: view.performance.now(), ...paint };
    lifted = next;
    // The copy stands on the active child at once, so the colour never blinks before the frame.
    group.classList.add("is-sliding");
    if (!flying) group.appendChild(ghost);
    ghost.style.left = `${from.left}px`;
    ghost.style.top = `${from.top}px`;
    ghost.style.width = `${from.width}px`;
    ghost.style.height = `${from.height}px`;
    view.requestAnimationFrame(() => settle(next));
  };

  doc.addEventListener("click", onClick, true);
  return () => {
    doc.removeEventListener("click", onClick, true);
    for (const group of doc.querySelectorAll<HTMLElement>(SLIDE_GROUPS)) end(group);
  };
}

/* ---- A state that changes ---- */

/** A state dot announces its change once: it swells to a quarter more, and a ring of its own colour leaves it. */
export function pulseDot(dot: Element): void {
  if (!moves()) return;
  const colour = getComputedStyle(dot).backgroundColor;
  const ring = (spread: number, share: number) =>
    `0 0 0 ${spread}px color-mix(in srgb, ${colour} ${share}%, transparent)`;
  // The curve sits on the rise alone: the dot swells to its largest in 70 ms and comes back evenly,
  // while the ring of its colour keeps widening to the end.
  dot.animate(
    [
      { boxShadow: ring(0, 55), transform: "scale(1)", easing: EASE_ARRIVE },
      { boxShadow: ring(3, 35), transform: "scale(1.25)", offset: 0.35 },
      { boxShadow: ring(7, 0), transform: "scale(1)" },
    ],
    { duration: MOTION.slow },
  );
}

/**
 * Watches the rows of a container whose rows carry `data-sid`, or `data-session-id` (a board,
 * the list of sessions, the fiches, the cards of the Simple): when the class of the dot of a row
 * changes, the dot pulses once. The rows are read after every render of the component, so a row
 * that appears (a view opened, a popover unfolded) is known before its dot changes, and a
 * container that leaves is forgotten.
 */
export function useDotPulse(scope: RefObject<HTMLElement | null>): void {
  const known = useRef(new Map<string, string>());

  useLayoutEffect(() => {
    const root = scope.current;
    const seen = new Set<string>();
    if (root) {
      root.querySelectorAll<HTMLElement>("[data-sid], [data-session-id]").forEach((row) => {
        const dot = row.querySelector(".dot");
        const id = row.dataset.sid ?? row.dataset.sessionId;
        if (!dot || !id) return;
        seen.add(id);
        const last = known.current.get(id);
        if (last !== undefined && last !== dot.className) pulseDot(dot);
        known.current.set(id, dot.className);
      });
    }
    for (const id of [...known.current.keys()]) {
      if (!seen.has(id)) known.current.delete(id);
    }
  });
}

/* ---- The board in movement ---- */

interface Placed extends Box {
  parent: Element;
  html: string;
  shown: boolean;
}

/**
 * A row counts as shown when it has a height, is not hidden, does not sit in a folded part
 * (an inert container below the scope), and is not the hidden end of a travel.
 */
const isShown = (row: HTMLElement, scope: HTMLElement): boolean => {
  if (row.classList.contains("is-travelling") || row.getBoundingClientRect().height === 0) return false;
  if (getComputedStyle(row).visibility === "hidden") return false;
  const folded = row.closest("[inert]");
  return folded === null || folded === scope || !scope.contains(folded);
};

const ARRIVE: Keyframe[] = [
  { opacity: 0, transform: "translateY(-4px)" },
  { opacity: 1, transform: "none" },
];

/** A copy of a row, standing where the row was. It takes no pointer and keeps no focus. */
function copyRow(root: HTMLElement, place: Placed): HTMLElement {
  const ghost = root.ownerDocument.createElement("div");
  ghost.className = "row-ghost";
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.left = `${place.left}px`;
  ghost.style.top = `${place.top}px`;
  ghost.style.width = `${place.width}px`;
  ghost.style.height = `${place.height}px`;
  ghost.innerHTML = place.html;
  // The copy is no row of the board: the hooks must not find it.
  ghost.firstElementChild?.removeAttribute("data-sid");
  root.appendChild(ghost);
  return ghost;
}

function arrive(row: HTMLElement, delay: number): void {
  row.getAnimations().forEach((animation) => animation.cancel());
  row.animate(ARRIVE, { duration: MOTION.base, easing: EASE_ARRIVE, delay });
}

/** A row that kept its place in the flow but moved on the page slides from where it was: both ends are written, a lone keyframe reads as the end. */
function shift(row: HTMLElement, dx: number, dy: number): void {
  row.getAnimations().forEach((animation) => animation.cancel());
  row.animate(
    [{ transform: `translate(${-dx}px, ${-dy}px)` }, { transform: "none" }],
    { duration: MOTION.base, easing: EASE_ARRIVE },
  );
}

/** A copy of the row as it is now carries its new state from where the row was to its group; the row waits there, hidden, and shows when the copy lands, identical to it. */
function travel(root: HTMLElement, row: HTMLElement, from: Placed, to: Placed): void {
  const ghost = copyRow(root, { ...to, left: from.left, top: from.top });
  row.classList.add("is-travelling");
  // The row itself is hidden: its dot announces the change from the copy that carries it.
  const dot = ghost.querySelector(".dot");
  if (dot) pulseDot(dot);
  const land = () => {
    ghost.remove();
    row.classList.remove("is-travelling");
  };
  const animation = ghost.animate(
    [
      { transform: "translate(0px, 0px)", height: `${from.height}px` },
      { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px)`, height: `${to.height}px` },
    ],
    { duration: MOTION.slow, easing: EASE_ARRIVE },
  );
  animation.onfinish = land;
  animation.oncancel = land;
}

/** A row that leaves fades where it stood, a step down. */
function leave(root: HTMLElement, place: Placed): void {
  const ghost = copyRow(root, place);
  const animation = ghost.animate(
    [
      { opacity: 1, transform: "translateY(0px)" },
      { opacity: 0, transform: "translateY(4px)" },
    ],
    { duration: MOTION.fast, easing: "ease-in" },
  );
  animation.onfinish = () => ghost.remove();
  animation.oncancel = () => ghost.remove();
}

/**
 * The board in movement, read after each change of `sessions`. The rows carry `data-sid`; the
 * blocks that only shift (the heads of the groups, the fold) carry `data-move`. The scope is
 * their scrolling container. A row that changes group travels there; the rows it passes shift;
 * a row that appears arrives from four pixels above; a row that disappears leaves where it stood.
 * `extra` is what else moves the rows (a fold that opens or closes).
 */
export function useBoardMotion(
  scope: RefObject<HTMLElement | null>,
  sessions: readonly unknown[],
  extra?: unknown,
): void {
  const known = useRef(new Map<string, Placed>());
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const before = known.current;
    const after = new Map<string, Placed>();
    const rows = new Map<string, HTMLElement>();
    const root = scope.current;
    if (!root) {
      before.clear();
      mounted.current = false;
      return;
    }
    root.querySelectorAll<HTMLElement>("[data-sid], [data-move]").forEach((row) => {
      const id = row.dataset.sid ?? (row.dataset.move ? `block:${row.dataset.move}` : undefined);
      if (!id) return;
      rows.set(id, row);
      after.set(id, {
        ...boxOf(row, root),
        parent: row.parentElement ?? root,
        html: row.outerHTML,
        shown: isShown(row, root),
      });
    });
    const animate = mounted.current && moves();
    let arrivals = 0;

    after.forEach((place, id) => {
      const row = rows.get(id);
      const last = before.get(id);
      if (!row) return;
      if (!last) {
        if (place.shown) {
          if (animate) arrive(row, Math.min(arrivals, 2) * 20);
          arrivals += 1;
        }
        return;
      }
      const canTravel = row.dataset.sid !== undefined;
      if (canTravel && last.parent !== place.parent) {
        if (place.shown && last.shown) {
          if (animate) travel(root, row, last, place);
        } else if (place.shown) {
          if (animate) arrive(row, 0);
        } else if (last.shown && animate) {
          leave(root, last);
        }
        return;
      }
      if (place.shown && !last.shown) {
        if (animate) arrive(row, 0);
      } else if (!place.shown && last.shown) {
        if (animate) leave(root, last);
      } else if (place.shown) {
        const dx = place.left - last.left;
        const dy = place.top - last.top;
        if (animate && (dx !== 0 || dy !== 0)) shift(row, dx, dy);
      }
    });
    before.forEach((place, id) => {
      if (!after.has(id) && place.shown && animate) leave(root, place);
    });

    known.current = after;
    mounted.current = true;
  }, [sessions, extra]);
}
