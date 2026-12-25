import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { GlancePayload } from "@thinnytt/shared";

/** The bundle id of the widget extension: the daemon writes beside it, into its own container. */
const WIDGET_BUNDLE_ID = "com.thinnytt.app.Widget";

/** The name of the file the widget reads, one glance in JSON. */
export const WIDGET_GLANCE_FILENAME = "glance.json";

/**
 * Where the widget of the Mac reads its glance: the Application Support folder of the container
 * of the extension, the one folder a sandboxed widget may read while the daemon, which is not
 * sandboxed, may write. The extension opens the same place through
 * `FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)`.
 */
export function widgetGlancePath(home: string): string {
  return join(
    home,
    "Library",
    "Containers",
    WIDGET_BUNDLE_ID,
    "Data",
    "Library",
    "Application Support",
    "ThinnyTT",
    WIDGET_GLANCE_FILENAME,
  );
}

/** The wait between the last change of the glance and its write, in milliseconds. */
const DEFAULT_DELAY_MS = 2000;

export interface WidgetGlanceWriterOptions {
  /**
   * The home the container of the widget lives under. Defaults to the home the process holds:
   * a daemon of a test gives the folder of its rehearsal and never writes the real home.
   */
  home?: string;
  /**
   * The wait between the last change and the write. Defaults to two seconds; a test gives a
   * small one and awaits a real short timer instead of sleeping two seconds.
   */
  delayMs?: number;
}

/**
 * The glance of a payload without its stamp of time. `generatedAt` is rebuilt on each glance and
 * carries nothing a widget draws, so it stays out of the comparison: only the content decides
 * whether a write is due. The keys keep their order, so the string is stable.
 */
function glanceContent(glance: GlancePayload): string {
  const { generatedAt: _generatedAt, ...rest } = glance;
  return JSON.stringify(rest);
}

/**
 * Writes the glance the widget of the Mac reads, at most two seconds after the last change.
 * A change restarts the timer, so a session at work writes the file once, not at each progress
 * step. Each write is one piece: a temporary file beside the target, then a rename, so the
 * widget never reads half a JSON. Every error is printed and never thrown: a widget that cannot
 * be written must not touch a session. On a machine that is not a Mac there is no widget and
 * nothing is written.
 */
export class WidgetGlanceWriter {
  /** The file to write, or null on a machine that is not a Mac (nothing is written then). */
  private readonly target: string | null;
  private readonly delayMs: number;
  /** The content of the last glance written, its stamp of time left out. */
  private lastWritten: string | null = null;
  /** The glance waiting for its timer. */
  private pending: GlancePayload | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WidgetGlanceWriterOptions = {}) {
    this.delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
    const home = options.home ?? process.env.HOME ?? homedir();
    this.target = process.platform === "darwin" ? widgetGlancePath(home) : null;
  }

  /** Gives the writer a fresh glance: scheduled for a write when its content changed. */
  public update(glance: GlancePayload): void {
    if (!this.target) return;
    const content = glanceContent(glance);
    // The same content as the last write is skipped, unless a glance still waits: a failed
    // write keeps its glance pending, and the fresh glance decides then, even when its content
    // is the one already on disk (a session that flapped back while the write was due).
    if (content === this.lastWritten && !this.pending) return;
    this.pending = glance;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.writeNow();
    }, this.delayMs);
  }

  /**
   * Writes what still waits, now. The daemon calls it at its shutdown, so the last state of a
   * session is not lost behind the two seconds of the timer.
   */
  public flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.writeNow();
  }

  private writeNow(): void {
    if (!this.target || !this.pending) return;
    const glance = this.pending;
    // A temporary file in the same folder, then a rename: the write lands in one piece.
    const temp = `${this.target}.${process.pid}.tmp`;
    try {
      // The folders and the file follow what the daemon writes under the home of the owner:
      // folders at 0700 (the base does), files that carry content at 0600 (daemon.json, the
      // socket of Computer Use). The extension runs as the same user and the file sits in its
      // own container, so it reads it; the rename keeps the mode of the temporary file.
      mkdirSync(dirname(this.target), { recursive: true, mode: 0o700 });
      writeFileSync(temp, JSON.stringify(glance), { encoding: "utf8", mode: 0o600 });
      renameSync(temp, this.target);
    } catch (error) {
      // The temp file is removed when it was written, so no half glance is left behind.
      try {
        rmSync(temp, { force: true });
      } catch {
        // The cleanup of a file that was never written is not worth a second error.
      }
      console.error(
        `[widget-glance] the glance of the widget was not written: ${error instanceof Error ? error.message : String(error)}`,
      );
      // The glance stays pending: the next update and the flush at the shutdown try again,
      // so a widget is not left on an old glance until the content changes once more.
      return;
    }
    // Only a write that landed is remembered as written: a failed one keeps its glance pending.
    this.pending = null;
    this.lastWritten = glanceContent(glance);
  }
}
