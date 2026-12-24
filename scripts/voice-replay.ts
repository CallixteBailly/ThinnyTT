/**
 * Reads the runs of the voice and prints the table of D5: the percentiles of the six clocks by
 * group, then the last twenty requests with their clocks. Never a text: the files hold counts,
 * kinds and times alone.
 *
 * Usage, from the root of the repository: bun scripts/voice-replay.ts [--days 7] [--dir <folder>]
 * The folder defaults to the runs of the home (~/.thinnytt/runs).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { VoiceClockRecorder } from "../packages/daemon/src/voice-clocks";

/** The shapes the script reads, as the files hold them (the contract lives in @thinnytt/shared). */
interface VoiceLatencyGroup {
  group: string;
  count: number;
  clocks: Record<string, { p50: number; p95: number; n: number } | undefined>;
}

interface VoiceLatencyReport {
  groups: VoiceLatencyGroup[];
  generatedAt: string;
  ignored: number;
  since: string | null;
}

function flag(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return null;
  return process.argv[index + 1] ?? null;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

const daysRaw = Number.parseInt(flag("--days") ?? "", 10);
const days = Number.isFinite(daysRaw) ? Math.min(90, Math.max(1, daysRaw)) : 7;
const dir = flag("--dir") ?? join(process.env.HOME || homedir(), ".thinnytt", "runs");

if (!existsSync(dir)) {
  console.log(`Aucune mesure de la voix (${dir} n'existe pas encore).`);
  process.exit(0);
}

// The recorder is built on the folder as it is: latency() reads the files, writes nothing.
const recorder = new VoiceClockRecorder({ dir });
const report: VoiceLatencyReport = recorder.latency(days);

const CELL_CLOCKS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "feedback", label: "retour" },
  { key: "action", label: "premiere action" },
  { key: "answer", label: "premiere reponse" },
  { key: "done", label: "fin" },
];

function cell(group: VoiceLatencyGroup, key: string): string {
  const stat = group.clocks[key];
  if (!stat || stat.n === 0) return "-";
  return `${stat.p50} / ${stat.p95}`;
}

console.log(
  `Mesures de la voix: ${days} dernier(s) jour(s)` +
    (report.since ? `, depuis ${report.since}` : "") +
    `. ${report.groups.reduce((total, group) => total + group.count, 0)} demande(s), ` +
    `${report.ignored} ignoree(s) comme ne lui etant pas adressee(s).`,
);
console.log("");
console.log(
  "groupe          n    " +
    CELL_CLOCKS.map((clock) => `${clock.label} (p50 / p95)`).join("   "),
);
for (const group of report.groups) {
  const row =
    group.group.padEnd(15) +
    String(group.count).padStart(4) +
    "   " +
    CELL_CLOCKS.map((clock) => cell(group, clock.key).padEnd(24)).join(" ");
  console.log(row);
}
console.log("");
console.log("Temps en ms depuis la fin de la parole; une action negative a passe avant elle.");

// The last twenty requests, oldest last. The same reading as latency(), one summary by file.
interface SummaryRecord {
  requestId: string;
  startedAt: number;
  kind: string;
  shortcutKind?: string;
  startedBy?: string;
  ok: boolean;
  ignored?: boolean;
  clocks: Record<string, number>;
}

const summaries: SummaryRecord[] = [];
for (const name of readdirSync(dir)) {
  if (!/^voice-[A-Za-z0-9-]{1,64}\.jsonl$/.test(name)) continue;
  const raw = readFileSync(join(dir, name), "utf8");
  let summary: SummaryRecord | null = null;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed.t === "summary") summary = parsed as unknown as SummaryRecord;
    } catch {
      // A half-written line at the end of a file is skipped.
    }
  }
  if (summary) summaries.push(summary);
}
summaries.sort((a, b) => a.startedAt - b.startedAt);

console.log("");
console.log("Les 20 dernieres demandes:");
const last = summaries.slice(-20);
if (last.length === 0) {
  console.log("  (aucune)");
} else {
  for (const summary of last) {
    const clocks = Object.entries(summary.clocks ?? {})
      .map(([name, value]) => `${name} ${value}`)
      .join(", ");
    const kind = summary.shortcutKind ? `${summary.kind} (${summary.shortcutKind})` : summary.kind;
    const marks = [summary.ignored === true ? "ignoree" : summary.ok ? "ok" : "en erreur"];
    if (summary.startedBy) marks.push(summary.startedBy);
    console.log(`  ${summary.requestId}  ${kind}  [${marks.join(", ")}]  ${clocks || "(aucune horloge)"}`);
  }
}
