import type { SessionMessage } from "@thinnytt/shared";
import { tr, type TKey, type Translate, type UiLang } from "../../i18n";
import { describeTool, type ToolCategory } from "./toolPresentation";
import { formatDuration } from "./transcript";

/**
 * The segments of the duration band of a report: what the last turn of a session spent its
 * time on. One segment per tool call with a known duration, proportional widths, and a
 * closing segment for the time spent outside the tool calls. Pure functions, no React.
 */

/** A call shorter than this is noise on the band, as it is on the tool rows. */
const MIN_SEGMENT_MS = 1000;

/** The legend names at most this many calls. */
const LEGEND_MAX = 4;

/** The category labels of the tool cards, so the legend names a call the same way. */
const CATEGORY_KEYS: Record<ToolCategory, TKey> = {
  read: "toolCatRead",
  edit: "toolCatEdit",
  write: "toolCatWrite",
  shell: "toolCatShell",
  search: "toolCatSearch",
  web: "toolCatWeb",
  agent: "toolCatAgent",
  todo: "toolCatTodo",
  mission: "toolCatMission",
  computer: "toolCatComputer",
  other: "toolCatOther",
};

/** One segment of the band. */
export interface DurationSegment {
  /** The label the tool cards use for the call. */
  label: string;
  durationMs: number;
  /** Flex grow factor: the width of the segment is proportional to it. */
  grow: number;
  /** 0, 1 or 2: the neutral tone, cycling in call order. -1 for the closing segment. */
  tone: number;
}

/** One entry of the legend under the band. */
export interface DurationLegendEntry {
  /** Tone of its segment on the band: 0, 1 or 2; -1 for the closing segment. */
  tone: number;
  label: string;
  /** The duration as the tool rows show it. */
  duration: string;
  /** True for the closing segment: the time outside the tool calls. */
  closing: boolean;
}

/** The class that gives a segment, or its swatch in the legend, the tone of the band. */
export function segmentToneClass(tone: number): string {
  return tone < 0 ? "is-rest" : `is-tone-${tone}`;
}

/** How a tool card names its call: the category, then what the call acted on. */
function callLabel(call: SessionMessage, lang: UiLang): string {
  const presentation = describeTool(call.toolName, call.toolInput, call.filePaths);
  const category = tr(lang, CATEGORY_KEYS[presentation.category]);
  const subject = presentation.subject;
  return subject ? `${category} · ${subject}` : category;
}

/**
 * The segments of the band, in call order. When the calls do not fill the whole turn and the
 * turn duration is known, a closing segment stands for the time outside the tool calls. The
 * band is empty when no call of the turn has a known duration: nothing is invented.
 */
export function turnDurationSegments(
  calls: SessionMessage[],
  lastTurnMs: number | null | undefined,
  lang: UiLang
): DurationSegment[] {
  const known = calls.filter(
    (call) => typeof call.durationMs === "number" && call.durationMs >= MIN_SEGMENT_MS
  );
  const segments: DurationSegment[] = known.map((call, index) => ({
    label: callLabel(call, lang),
    durationMs: call.durationMs as number,
    grow: call.durationMs as number,
    tone: index % 3,
  }));
  if (segments.length === 0) return [];
  if (typeof lastTurnMs === "number" && lastTurnMs > 0) {
    const spent = segments.reduce((total, segment) => total + segment.durationMs, 0);
    if (spent < lastTurnMs) {
      const rest = lastTurnMs - spent;
      segments.push({ label: tr(lang, "reportOutsideTools"), durationMs: rest, grow: rest, tone: -1 });
    }
  }
  return segments;
}

/**
 * The legend under the band: the longest calls, at most four, in the order of the band so the
 * reader maps each entry to its segment, then the closing segment when there is one.
 */
export function turnDurationLegend(segments: DurationSegment[], lang: UiLang): DurationLegendEntry[] {
  const translate: Translate = (key, vars) => tr(lang, key, vars);
  const named = new Set(
    segments
      .filter((segment) => segment.tone >= 0)
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, LEGEND_MAX)
  );
  return segments
    .filter((segment) => segment.tone < 0 || named.has(segment))
    .map((segment) => ({
      tone: segment.tone,
      label: segment.label,
      duration: formatDuration(segment.durationMs, lang, translate),
      closing: segment.tone < 0,
    }));
}
