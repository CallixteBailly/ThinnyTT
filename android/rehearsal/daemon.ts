/**
 * The daemon of rehearsal: a daemon on an empty base, quiet agents that follow the scenario,
 * seeds of neutral data, and its two ears open for the application and for the owner's console.
 * Run from the root of the repository with `bun android/rehearsal/daemon.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAccess } from "../../packages/daemon/src/remote-access";
import { startQuietServer, type QuietServer } from "../../packages/daemon/tests/support/quietServer";
import { scenarioAdapter } from "./scenario";

/** The port the second ear of the rehearsal holds when none is asked. */
const EAR_PORT = 47423;
/** Where the tokens and the state of the rehearsal are written. Never committed. */
const OUT_DIR = join(import.meta.dir, "out");
/** The answer the model of the assistant gives, always the same. */
const ASSISTANT_REPLY = "Voici la réponse de la répétition";
/** The endpoint the assistant of the rehearsal answers, in place of the real provider. */
const MODEL_ENDPOINT = "https://api.anthropic.com/v1/messages";

export interface RehearsalOptions {
  /** The port of the second ear. 47423 when omitted, 0 asks the system. */
  earPort?: number;
  /**
   * The port asked for the first ear (the console of the owner). The support `startQuietServer`
   * opens its daemon on a port chosen by the system and takes no port, so this one cannot be
   * applied: the port really held is the one written in `out/state.json` and said on the standard
   * output.
   */
  mainPort?: number;
  /** The port of the door of failure. 47425 when omitted. */
  controlPort?: number;
}

export interface Rehearsal {
  /** The daemon of the rehearsal, with its base, its orchestrator and its quiet agents. */
  server: QuietServer;
  /** The second ear, the one the application pairs with. */
  ear: RemoteAccess;
  /** The port the second ear really holds. */
  earPort: number;
  /** The port the first ear really holds. */
  mainPort: number;
  /** The port the door of failure really holds. */
  controlPort: number;
  /** Settles the seeds, stops the server, gives the ports back. */
  stop(): Promise<void>;
}

/** The port the door of failure holds when none is asked. */
const CONTROL_PORT = 47425;
/** The words the ear answers, as the reason of its 500, while the door is on. */
const FAILURE_REASON = "La répétition panne sur demande";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a condition, 20 ms at a time; throws when it never comes. */
async function until(condition: () => boolean, what: string, limitMs = 20_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > limitMs) throw new Error(`the rehearsal did not reach: ${what}`);
    await wait(20);
  }
}

/**
 * Answers the model of the assistant in place of the provider, the way the tests of the assistant
 * stand in for Anthropic by replacing `fetch`: a request to the endpoint of the model gets the
 * words of the rehearsal, every other request goes where it was going. The key is invented at
 * run time: nothing real is ever named, and the request never leaves the process.
 */
function interceptModel(): () => void {
  const previous = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = ["rehearsal", "invented", "key"].join("-");
  const real = globalThis.fetch;
  const scripted = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(MODEL_ENDPOINT)) return real(input as RequestInfo, init);
    return new Response(JSON.stringify({ content: [{ type: "text", text: ASSISTANT_REPLY }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  globalThis.fetch = scripted;
  return () => {
    if (globalThis.fetch === scripted) globalThis.fetch = real;
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  };
}

/** A call of the seeds that must succeed: a refusal says itself and stops the rehearsal. */
async function must(server: QuietServer, method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await server.call(method, path, body);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`the rehearsal seed refused ${method} ${path}: ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

/**
 * The seeds: two projects ("Jardin", "Atelier") in folders made for the run, one task every day
 * at 08:00 that is on, one task every 30 minutes that is off, and three sessions, one running
 * long, one holding an approval, one completed with a transcript of every kind.
 */
async function seed(server: QuietServer, folders: string[]): Promise<void> {
  const folderFor = (name: string): string => {
    const folder = mkdtempSync(join(tmpdir(), `thinny-rehearsal-${name}-`));
    folders.push(folder);
    return folder;
  };
  const jardin = (await must(server, "POST", "/api/projects", {
    name: "Jardin",
    path: folderFor("jardin"),
    defaultAgent: "claude",
  })) as { project: { id: string } };
  const atelier = (await must(server, "POST", "/api/projects", {
    name: "Atelier",
    path: folderFor("atelier"),
    defaultAgent: "claude",
  })) as { project: { id: string } };

  await must(server, "POST", "/api/schedules", {
    title: "Veille du matin",
    prompt: "Donne les nouvelles du matin",
    agentType: "claude",
    projectId: jardin.project.id,
    timing: { kind: "daily", time: "08:00" },
  });
  const news = (await must(server, "POST", "/api/schedules", {
    title: "Nouveautés du projet",
    prompt: "Cherche les nouveautés du projet",
    agentType: "claude",
    projectId: atelier.project.id,
    timing: { kind: "every", everyMinutes: 30 },
  })) as { schedule: { id: string } };
  await must(server, "POST", `/api/schedules/${news.schedule.id}/enabled`, { enabled: false });

  const order = async (projectId: string, title: string, prompt: string): Promise<string> => {
    const created = (await must(server, "POST", "/api/sessions", { projectId, agentType: "claude", title, prompt })) as {
      session: { id: string };
    };
    return created.session.id;
  };
  const long = await order(jardin.project.id, "Surveillance du jardin", "Surveille longtemps le jardin");
  const waiting = await order(jardin.project.id, "Relevé à valider", "Attends mon accord avant de continuer");
  const done = await order(atelier.project.id, "Tour de l'atelier", "Fais le tour de l'atelier");

  await until(() => server.db.getSession(long)?.status === "running", "the session that runs long");
  await until(() => server.db.getSession(waiting)?.status === "waiting_approval", "the session that waits");
  await until(() => server.db.getSession(done)?.status === "completed", "the session that completes");
}

/**
 * Starts the daemon of rehearsal: the quiet agents follow the scenario, the second ear waits on
 * the loopback in plain http, the seeds are in place, the state is written under
 * `android/rehearsal/out/` and one line on the standard output says the two addresses.
 */
export async function startRehearsal(options: RehearsalOptions = {}): Promise<Rehearsal> {
  const restoreModel = interceptModel();
  const server = await startQuietServer({ adapters: { claude: scenarioAdapter() }, remoteHostname: "127.0.0.1" });
  // The scenario lives under the mode "ask": an approval of a turn waits for a decision, as the
  // contract reads it. The default of the daemon answers by itself and waits for no one. The
  // assistant takes the scripted provider and keeps no memory: the reply is always the same.
  server.db.saveSettingsPatch({ agentApprovals: "ask", assistantProvider: "anthropic", assistantMemory: false });
  // The door of failure: a rehearsal-only control that makes the ear answer 500 to the answers
  // of an approval, so an instrumented test can walk a failure from the wrist. The handle of
  // the ear is wrapped in place (the server reads it on each request), and the door itself is
  // a tiny server of its own, on the loopback, with one route.
  const failure = { on: false };
  const earHandle = server.ear as unknown as {
    handle: (req: Request, srv: unknown) => Promise<Response>;
  };
  const originalHandle = earHandle.handle.bind(server.ear);
  earHandle.handle = async (req: Request, srv: unknown) => {
    if (failure.on) {
      const url = new URL(req.url);
      if (req.method === "POST" && /^\/api\/approvals\/[^/]+\/resolve$/.test(url.pathname)) {
        return new Response(JSON.stringify({ error: FAILURE_REASON }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
    }
    return originalHandle(req, srv);
  };
  const control = Bun.serve({
    port: options.controlPort ?? CONTROL_PORT,
    fetch: async (req) => {
      const url = new URL(req.url);
      // The routes that write are closed to everyone but the holder of the token of the
      // daemon (the tests and the script of the rehearsal hold it); the reading route
      // answers a flag alone and stays open.
      if (req.method === "POST") {
        if (req.headers.get("x-rehearsal-token") !== server.headers.Authorization.replace(/^Bearer /, "")) {
          return Response.json({ error: "Not found" }, { status: 401 });
        }
      }
      if (url.pathname === "/fail500" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as { on?: unknown };
        failure.on = body.on === true;
        return Response.json({ failing: failure.on });
      }
      if (url.pathname === "/fail500" && req.method === "GET") {
        return Response.json({ failing: failure.on });
      }
      // The captures the instrumented tests took: the gradle run that holds the tests
      // uninstalls the applications at its end, and the uninstall takes the files of the
      // applications with it. The tests send the PNGs here (base64), the door writes them
      // under out/captures/, and the script of the rehearsal pulls them from there.
      if (url.pathname === "/captures" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as { name?: unknown; base64?: unknown };
        const name = typeof body.name === "string" ? body.name.replace(/[^A-Za-z0-9._-]/g, "_") : "";
        if (!name || typeof body.base64 !== "string") {
          return Response.json({ error: "name and base64 are required" }, { status: 400 });
        }
        const dir = join(OUT_DIR, "captures");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, name), Buffer.from(body.base64, "base64"));
        return Response.json({ saved: name });
      }
      return new Response("not found", { status: 404 });
    },
  });
  // The port of a server of Bun reads as optional: a port that never came is a failure of
  // the listener, not an empty choice, so the start says it at once.
  const controlPort = control.port ?? (options.controlPort ?? CONTROL_PORT);
  const earPort = await server.ear.start(options.earPort ?? EAR_PORT);
  const folders: string[] = [];
  await seed(server, folders);
  const mainPort = Number(new URL(server.baseUrl).port);

  mkdirSync(OUT_DIR, { recursive: true });
  const state = {
    writtenAt: new Date().toISOString(),
    ear: { port: earPort, url: `http://127.0.0.1:${earPort}` },
    main: { port: mainPort, url: `http://127.0.0.1:${mainPort}` },
    control: { port: controlPort, url: `http://127.0.0.1:${controlPort}` },
    token: server.headers.Authorization.replace(/^Bearer /, ""),
  };
  writeFileSync(join(OUT_DIR, "state.json"), `${JSON.stringify(state, null, 2)}\n`);
  console.log(
    `rehearsal: ear http://127.0.0.1:${earPort}, main http://127.0.0.1:${mainPort}, door http://127.0.0.1:${controlPort}`,
  );

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    // The seeds that still hold an approval are answered before the daemon stops: the stop of the
    // daemon resolves what is left on its own, and a turn cut there would write after the base
    // closed. The long session goes through the cancel of the session, which waits for the turn
    // to be written.
    for (const approval of server.db.listApprovals("pending")) {
      server.orchestrator.resolveApproval(approval.id, "deny");
    }
    for (const session of server.db.listSessions()) {
      if (session.status === "running" || session.status === "waiting_approval") {
        await server.orchestrator.cancelSession(session.id);
      }
    }
    await wait(50);
    restoreModel();
    // The ear takes its own handler back: the wrapper of the door does not outlive the
    // rehearsal, and the ear object is left as it was found.
    earHandle.handle = originalHandle;
    await server.stop();
    control.stop(true);
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  };
  return { server, ear: server.ear, earPort, mainPort, controlPort, stop };
}

/** Run as a script: the rehearsal stays up until SIGTERM or SIGINT, then stops the server. */
if (import.meta.main) {
  const rehearsal = await startRehearsal();
  const end = async (): Promise<void> => {
    await rehearsal.stop();
    process.exit(0);
  };
  process.on("SIGTERM", () => void end());
  process.on("SIGINT", () => void end());
}
