import { isTtsDraftName, type ResolvedLanguage, type TtsDesignedVoice, type TtsDraftMeta } from "@thinnytt/shared";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, type Stats } from "node:fs";
import { join } from "node:path";
import type { ThinnyDatabase } from "./db";
import { TtsError, type TtsVoiceStoreLike } from "./tts";

/** A voice id: the UUID the store draws itself, in lower case, and nothing else. */
const VOICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** True when `id` has the shape of a voice this store created itself. */
export function isTtsVoiceId(id: string): boolean {
  return VOICE_ID.test(id);
}

/** A plain file name of tmp: no folder part, no surprise. */
const TMP_ENTRY = /^[A-Za-z0-9._-]+$/;
/** An hour: a request holds the wav of its synthesis for four minutes at most. */
const TMP_TTL_MS = 3600_000;

/** The stat of a plain file that can be read now, else null: a folder, a link gone, an entry that left. */
function plainFileStat(path: string): Stats | null {
  try {
    const info = statSync(path);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

/** Removes a plain file and says nothing when the system refuses: the next cleanup finds it. */
function removeFile(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // Refused or held: it goes at the next cleanup.
  }
}

/** A name holds 1 to 40 characters once trimmed; else the sentence of its refusal. */
export function voiceNameProblem(name: string): string | null {
  const text = name.trim();
  if (text.length < 1 || text.length > 40) return "the name must have 1 to 40 characters";
  return null;
}

/** A description holds 1 to 400 characters once trimmed; else the sentence of its refusal. */
export function descriptionProblem(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length < 1 || trimmed.length > 400) return "the description must have 1 to 400 characters";
  return null;
}

/** A day: past this age a draft of the studio is forgotten. */
const DRAFT_TTL_MS = 24 * 3600_000;

/**
 * The voices created from a description and the drafts of the attempts not kept yet. The samples
 * live in `<dir>/voices/<id>.wav`, the drafts in `<dir>/drafts/<seed>-<language>.wav` with a JSON
 * sidecar. Nothing of a request enters a path unchecked: a draft name passes `isTtsDraftName`
 * first, and the id of a voice is the UUID the store draws itself.
 */
export class TtsVoiceStore implements TtsVoiceStoreLike {
  readonly dir: string;

  private readonly db: ThinnyDatabase;

  constructor(db: ThinnyDatabase, dir: string) {
    this.db = db;
    this.dir = dir;
    this.ensureFolders();
  }

  /** The three folders of the store, made again before each write: an outside hand may have removed them while the daemon ran. */
  private ensureFolders(): void {
    for (const sub of ["voices", "drafts", "tmp"]) {
      mkdirSync(join(this.dir, sub), { recursive: true });
    }
  }

  list(): TtsDesignedVoice[] {
    return this.db.listTtsVoices();
  }

  /** Keeps a draft under a name: its WAV moves to voices/<id>.wav, its row is written. */
  async create(input: { name: string; draft: string; now?: string }): Promise<TtsDesignedVoice> {
    this.ensureFolders();
    const name = input.name.trim();
    const problem = voiceNameProblem(name);
    if (problem) throw new TtsError("bad_request", problem, 400);
    const wavPath = this.draftWavPath(input.draft);
    const meta = this.draftMeta(input.draft);
    if (!wavPath || !meta) throw new TtsError("draft_missing", `The draft ${input.draft} is gone.`, 404);
    const descProblem = descriptionProblem(meta.description);
    if (descProblem) throw new TtsError("bad_request", descProblem, 400);
    const id = crypto.randomUUID();
    // The sample is written before the row: a row without its file never exists.
    const audio = readFileSync(wavPath);
    writeFileSync(join(this.dir, "voices", `${id}.wav`), audio);
    rmSync(wavPath, { force: true });
    rmSync(join(this.dir, "drafts", `${input.draft}.json`), { force: true });
    const createdAt = input.now ?? new Date().toISOString();
    return this.db.createTtsVoice({
      id,
      name,
      description: meta.description,
      language: meta.language,
      seed: meta.seed,
      createdAt,
    });
  }

  /** The row first, then the file. A voice already forgotten, or an id that is not a UUID, changes nothing. */
  async remove(id: string): Promise<boolean> {
    if (!isTtsVoiceId(id)) return false;
    if (!this.db.deleteTtsVoice(id)) return false;
    rmSync(join(this.dir, "voices", `${id}.wav`), { force: true });
    return true;
  }

  samplePath(id: string): string | null {
    if (!isTtsVoiceId(id)) return null;
    const path = join(this.dir, "voices", `${id}.wav`);
    return existsSync(path) ? path : null;
  }

  draftWavPath(draft: string): string | null {
    if (!isTtsDraftName(draft)) return null;
    const path = join(this.dir, "drafts", `${draft}.wav`);
    return existsSync(path) ? path : null;
  }

  draftMeta(draft: string): TtsDraftMeta | null {
    if (!isTtsDraftName(draft)) return null;
    const path = join(this.dir, "drafts", `${draft}.json`);
    if (!existsSync(path)) return null;
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
      const meta = parsed as Partial<TtsDraftMeta>;
      if (typeof meta.description !== "string" || typeof meta.createdAt !== "string") return null;
      if ((meta.language !== "fr" && meta.language !== "en") || !Number.isInteger(meta.seed)) return null;
      return meta as TtsDraftMeta;
    } catch {
      return null;
    }
  }

  /** Writes the WAV of an attempt and its sidecar; returns the name of the draft. */
  writeDraft(input: { seed: number; language: ResolvedLanguage; audio: Uint8Array; description: string; createdAt: string }): string {
    this.ensureFolders();
    const name = `${input.seed}-${input.language}`;
    if (!isTtsDraftName(name)) throw new TtsError("bad_request", `The draft name "${name}" is not valid.`, 400);
    writeFileSync(join(this.dir, "drafts", `${name}.wav`), input.audio);
    writeFileSync(
      join(this.dir, "drafts", `${name}.json`),
      JSON.stringify({ seed: input.seed, description: input.description, language: input.language, createdAt: input.createdAt }),
    );
    return name;
  }

  /**
   * The drafts older than a day are deleted, with their WAV; the wavs of tmp nobody took follow.
   * Returns how many drafts went. Plain files alone go: a folder where a file was expected stays,
   * and nothing here throws (under Bun the removal of a folder as a file does).
   */
  cleanDrafts(now?: number): number {
    const at = now ?? Date.now();
    const draftsDir = join(this.dir, "drafts");
    let entries: string[];
    try {
      entries = readdirSync(draftsDir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const name = entry.slice(0, -".json".length);
      if (!isTtsDraftName(name)) continue;
      const meta = this.draftMeta(name);
      if (!meta) continue;
      const created = Date.parse(meta.createdAt);
      if (!Number.isFinite(created) || at - created < DRAFT_TTL_MS) continue;
      if (!plainFileStat(join(draftsDir, entry))) continue;
      removeFile(join(draftsDir, entry));
      if (plainFileStat(join(draftsDir, `${name}.wav`))) removeFile(join(draftsDir, `${name}.wav`));
      removed += 1;
    }
    // A synthesis writes its wav into tmp and only the reader deletes it: one that timed out, a
    // worker that died mid-answer or a stop while answering leaves it behind. A request holds its
    // wav for four minutes at most (a load of 120 s and a synthesis of 120 s), so anything older
    // than an hour there is lost already.
    let tmpEntries: string[];
    try {
      tmpEntries = readdirSync(join(this.dir, "tmp"));
    } catch {
      return removed;
    }
    for (const entry of tmpEntries) {
      if (!entry.endsWith(".wav") || !TMP_ENTRY.test(entry)) continue;
      const path = join(this.dir, "tmp", entry);
      const info = plainFileStat(path);
      if (!info || at - info.mtimeMs < TMP_TTL_MS) continue;
      removeFile(path);
    }
    return removed;
  }
}
