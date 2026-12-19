import { DEFAULT_TTS_VOICE, isTtsDraftName, type ResolvedLanguage } from "@thinnytt/shared";
import { readFileSync } from "node:fs";
import { TtsError, type TtsEngine } from "./tts";
import type { TtsVoiceStore } from "./tts-voices";

export interface TtsRouteContext {
  engine: TtsEngine;
  /** The voices of the engine, to forget one. */
  voices: TtsVoiceStore;
  currentVoice: () => string;
  currentLanguage: () => ResolvedLanguage;
  setCurrentVoice: (voice: string) => void;
  json: (body: unknown, status?: number) => Response;
  parseJson: (req: Request) => Promise<Record<string, unknown>>;
  audio: (bytes: Uint8Array, status?: number) => Response;
}

/** The id of a kept voice in a route: letters, digits, hyphens, at most 64. */
const VOICE_ID = /^[A-Za-z0-9-]{1,64}$/;

/** The body says `fr` or `en`, else the language of the settings decides. */
function askedLanguage(body: Record<string, unknown>, fallback: () => ResolvedLanguage): ResolvedLanguage {
  const asked = body.language;
  return asked === "fr" || asked === "en" ? asked : fallback();
}

/** The body of a POST: what is not JSON is refused before anything touches the engine. */
async function readBody(ctx: TtsRouteContext, req: Request): Promise<Record<string, unknown>> {
  try {
    return await ctx.parseJson(req);
  } catch {
    throw new TtsError("bad_request", "The body is not valid JSON.", 400);
  }
}

/** The audio of an attempt, with the three headers the page reads. */
function spokenAudio(ctx: TtsRouteContext, result: { audio: Uint8Array; durationMs: number; elapsedMs: number; model: string }): Response {
  const reply = ctx.audio(result.audio);
  reply.headers.set("X-Thinny-Tts-Duration-Ms", String(result.durationMs));
  reply.headers.set("X-Thinny-Tts-Elapsed-Ms", String(result.elapsedMs));
  reply.headers.set("X-Thinny-Tts-Model", result.model);
  return reply;
}

/**
 * The routes under /api/tts. Answers null when the path is not one of them. Every call to the
 * engine is caught: a TtsError becomes its own code and status, anything else a plain refusal.
 */
export async function handleTtsRoute(
  ctx: TtsRouteContext,
  req: Request,
  method: string,
  pathname: string,
): Promise<Response | null> {
  if (!pathname.startsWith("/api/tts")) return null;
  try {
    // The state of the engine, for the page of the voice.
    if (method === "GET" && pathname === "/api/tts") {
      return ctx.json({ status: ctx.engine.refreshStatus() });
    }

    // A sentence read aloud with the current voice, or with the ones the body asks for.
    if (method === "POST" && pathname === "/api/tts/synthesize") {
      const body = await readBody(ctx, req);
      if (typeof body.text !== "string") throw new TtsError("bad_request", "The text must be a text.", 400);
      const result = await ctx.engine.speak(body.text, {
        language: askedLanguage(body, ctx.currentLanguage),
        voice: typeof body.voice === "string" ? body.voice : undefined,
        draft: typeof body.draft === "string" ? body.draft : undefined,
      });
      return spokenAudio(ctx, result);
    }

    // An attempt of voice: it stays a draft until it is kept.
    if (method === "POST" && pathname === "/api/tts/design") {
      const body = await readBody(ctx, req);
      if (typeof body.description !== "string") throw new TtsError("bad_request", "The description must be a text.", 400);
      const made = await ctx.engine.design(body.description, askedLanguage(body, ctx.currentLanguage));
      return ctx.json(made, 201);
    }

    // The audio of an attempt not kept yet.
    const draftMatch = pathname.match(/^\/api\/tts\/drafts\/([^/]+)\.wav$/);
    if (method === "GET" && draftMatch) {
      const name = draftMatch[1]!;
      const wavPath = isTtsDraftName(name) ? ctx.voices.draftWavPath(name) : null;
      if (!wavPath) throw new TtsError("not_found", `The draft ${name} is gone.`, 404);
      return ctx.audio(new Uint8Array(readFileSync(wavPath)));
    }

    // The kept voices.
    if (pathname === "/api/tts/voices") {
      if (method === "GET") {
        return ctx.json({ voices: ctx.voices.list() });
      }
      if (method === "POST") {
        const body = await readBody(ctx, req);
        if (typeof body.name !== "string") throw new TtsError("bad_request", "The name must be a text.", 400);
        if (typeof body.draft !== "string") throw new TtsError("bad_request", "The draft must be a text.", 400);
        const voice = await ctx.voices.create({ name: body.name, draft: body.draft });
        return ctx.json({ voice }, 201);
      }
    }

    // One kept voice: its sample is read, the voice itself is forgotten.
    const voiceMatch = pathname.match(/^\/api\/tts\/voices\/([^/]+)(\/sample\.wav)?$/);
    if (voiceMatch) {
      const id = voiceMatch[1]!;
      if (!VOICE_ID.test(id)) throw new TtsError("not_found", `The voice ${id} does not exist.`, 404);
      if (method === "GET" && voiceMatch[2]) {
        const samplePath = ctx.voices.samplePath(id);
        if (!samplePath) throw new TtsError("not_found", `The sample of the voice ${id} is gone.`, 404);
        return ctx.audio(new Uint8Array(readFileSync(samplePath)));
      }
      if (method === "DELETE" && !voiceMatch[2]) {
        const wasCurrent = ctx.currentVoice() === `designed:${id}`;
        const removed = await ctx.voices.remove(id);
        if (!removed) throw new TtsError("not_found", `The voice ${id} does not exist.`, 404);
        // A voice forgotten cannot stay the current one: the default voice takes its place.
        if (wasCurrent) ctx.setCurrentVoice(DEFAULT_TTS_VOICE);
        return ctx.json({ voices: ctx.voices.list() });
      }
    }

    // The installation of the engine: started from the Mac, followed, cancelled.
    if (pathname === "/api/tts/install") {
      if (method === "POST") {
        if (ctx.engine.status().installing) {
          throw new TtsError("install_running", "An installation is already running.", 409);
        }
        // The installation goes on its own: the engine keeps its error for the status.
        void ctx.engine.install().catch(() => undefined);
        return ctx.json({ installing: true }, 202);
      }
      if (method === "DELETE") {
        await ctx.engine.cancelInstall();
        return ctx.json({ cancelled: true });
      }
    }
  } catch (err) {
    if (err instanceof TtsError) {
      return ctx.json({ error: err.message, code: err.code }, err.status);
    }
    return ctx.json({ error: "The voice engine failed", code: "internal" }, 500);
  }
  return null;
}
