// @daemon-test loopback
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startRehearsal, type Rehearsal } from "../../../android/rehearsal/daemon";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a condition, 20 ms at a time; throws when it never comes. */
async function until(condition: () => boolean, what: string, limitMs = 20_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > limitMs) throw new Error(`the rehearsal did not reach: ${what}`);
    await wait(20);
  }
}

let rig: Rehearsal | null = null;
let phone: { port: number; token: string } | null = null;

/** Calls the routes the phone uses, through the ear, with the token of the paired phone. */
const call = (method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(`http://127.0.0.1:${phone!.port}${path}`, {
    method,
    headers: { Authorization: `Bearer ${phone!.token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** A refusal read as a body would fail later as a confusing diff of shapes: say it at once. */
const answer = async (method: string, path: string, body?: unknown): Promise<Record<string, unknown>> => {
  const response = await call(method, path, body);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`the daemon refused ${method} ${path}: ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
};

beforeAll(async () => {
  rig = await startRehearsal({ earPort: 0, mainPort: 0, controlPort: 0 });
  const asked = (await (await rig.server.call("POST", "/api/remote")).json()) as {
    remote: { pairing: { code: string } };
  };
  const paired = await fetch(`http://127.0.0.1:${rig.earPort}/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: asked.remote.pairing.code, name: "Téléphone de répétition" }),
  });
  expect(paired.status).toBe(200);
  const linked = (await paired.json()) as { deviceToken: string };
  phone = { port: rig.earPort, token: linked.deviceToken };
});

afterAll(async () => {
  if (rig) {
    await rig.stop();
    rig = null;
  }
  phone = null;
});

describe("the daemon of rehearsal", () => {
  test("the ear refuses a stranger, the seeds hold two projects, two tasks and three sessions", async () => {
    expect(rig).not.toBeNull();
    // The ear without a token is refused, as the manual run checks with curl.
    const stranger = await fetch(`http://127.0.0.1:${rig!.earPort}/api/sessions`);
    expect(stranger.status).toBe(401);

    const projects = (await answer("GET", "/api/projects")).projects as Array<{ id: string; name: string }>;
    expect(projects.map((project) => project.name).sort()).toEqual(["Atelier", "Jardin"]);

    const schedules = (await answer("GET", "/api/schedules")).schedules as Array<{
      title: string;
      enabled: boolean;
      timing: Record<string, unknown>;
    }>;
    expect(schedules).toHaveLength(2);
    const morning = schedules.find((schedule) => schedule.title === "Veille du matin")!;
    const news = schedules.find((schedule) => schedule.title === "Nouveautés du projet")!;
    expect(morning.enabled).toBe(true);
    expect(morning.timing).toEqual({ kind: "daily", time: "08:00" });
    expect(news.enabled).toBe(false);
    expect(news.timing).toEqual({ kind: "every", everyMinutes: 30 });

    const sessions = (await answer("GET", "/api/sessions")).sessions as Array<{
      id: string;
      status: string;
    }>;
    expect(sessions).toHaveLength(3);
    expect(sessions.map((session) => session.status).sort()).toEqual(["completed", "running", "waiting_approval"]);
    // The completed seed holds a transcript of every kind: a reasoning, a tool call with its
    // result merged into it, and a line of answer.
    const done = sessions.find((session) => session.status === "completed")!;
    const detail = (await answer("GET", `/api/sessions/${done.id}`)) as {
      session: { projectId: string };
      messages: Array<{ kind?: string; role: string; content: string; toolStatus?: string | null; toolOutput?: string | null }>;
    };
    expect(projects.some((project) => project.id === detail.session.projectId)).toBe(true);
    const kinds = detail.messages.map((message) => message.kind ?? "text");
    expect(kinds).toContain("thinking");
    expect(kinds).toContain("tool_call");
    // The line of answer stands once: the scenario streams it as the real agents do, and
    // the daemon stores the output of a turn only when nothing was streamed (a whole
    // message sent through onMessage was stored a second time at the end of the turn).
    const answers = detail.messages.filter((message) => (message.kind ?? "text") === "text" && message.role === "assistant");
    expect(answers).toHaveLength(1);
    expect(answers[0]!.content).toBe("Le relevé du jardin est là.");
    const call = detail.messages.find((message) => message.kind === "tool_call")!;
    expect(call.toolStatus).toBe("success");
    expect(call.toolOutput).toContain("niveau.txt: 12 cm");

    // The state written at start holds the two ports the daemon really holds.
    const state = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "..", "android", "rehearsal", "out", "state.json"), "utf8"),
    ) as { ear: { port: number }; main: { port: number } };
    expect(state.ear.port).toBe(rig!.earPort);
    expect(state.main.port).toBe(rig!.mainPort);
  });

  test("an order that waits holds an approval; allowed through the ear, the session completes", async () => {
    const projects = (await answer("GET", "/api/projects")).projects as Array<{ id: string; name: string }>;
    const jardin = projects.find((project) => project.name === "Jardin")!;
    const created = (await answer("POST", "/api/sessions", {
      projectId: jardin.id,
      agentType: "claude",
      title: "Essai d'attente",
      prompt: "Attends mon accord avant de continuer",
    })) as { session: { id: string } };
    const sessionId = created.session.id;

    await until(
      () => rig!.server.db.listApprovals("pending").some((approval) => approval.sessionId === sessionId),
      "the approval of the order that waits",
    );
    const approval = rig!.server.db.listApprovals("pending").find((entry) => entry.sessionId === sessionId)!;
    const resolved = await call("POST", `/api/approvals/${approval.id}/resolve`, { decision: "allow" });
    expect(resolved.status).toBe(200);

    await until(() => rig!.server.db.getSession(sessionId)?.status === "completed", "the end of the allowed turn");
    const detail = (await answer("GET", `/api/sessions/${sessionId}`)) as {
      session: { status: string };
      messages: Array<{ kind?: string; role: string; content: string }>;
    };
    expect(detail.session.status).toBe("completed");
    // The two lines of the turn (the one before the approval, the answer after it) are one
    // entry of the transcript, on two lines, and the answer is not stored a second time.
    const answers = detail.messages.filter((message) => message.role === "assistant" && (message.kind ?? "text") === "text");
    expect(answers).toHaveLength(1);
    expect(answers[0]!.content).toBe("Je lis le capteur du jardin, j'ai besoin de ton accord.\nRelevé fait : 12 cm.");
  });

  test("an order that fails ends the session in error", async () => {
    const projects = (await answer("GET", "/api/projects")).projects as Array<{ id: string; name: string }>;
    const atelier = projects.find((project) => project.name === "Atelier")!;
    const created = (await answer("POST", "/api/sessions", {
      projectId: atelier.id,
      agentType: "claude",
      title: "Essai d'échec",
      prompt: "Échoue sur demande",
    })) as { session: { id: string } };
    const sessionId = created.session.id;

    await until(() => rig!.server.db.getSession(sessionId)?.status === "error", "the turn that fails");
    const detail = (await answer("GET", `/api/sessions/${sessionId}`)) as {
      session: { status: string; lastSummary: string | null };
    };
    expect(detail.session.status).toBe("error");
    expect(detail.session.lastSummary).toContain("échoué");
  });

  test("the assistant answers the words of the rehearsal, with a text to read aloud", async () => {
    // The daemon says one line of routing on the standard output for each turn of its assistant;
    // the suite keeps its own output clean, so the line is held back for the call alone.
    const said = console.log;
    console.log = () => undefined;
    let reply: { replyText: string; speechText: string | null };
    try {
      reply = (await answer("POST", "/api/assistant/message", {
        text: "Donne-moi la phrase de la répétition",
        language: "fr",
      })) as { replyText: string; speechText: string | null };
    } finally {
      console.log = said;
    }
    expect(reply.replyText).toBe("Voici la réponse de la répétition");
    expect(typeof reply.speechText).toBe("string");
    expect((reply.speechText ?? "").length).toBeGreaterThan(0);
  });

  test("a write on the door without the token is refused and changes nothing", async () => {
    const state = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "..", "android", "rehearsal", "out", "state.json"), "utf8"),
    ) as { control: { port: number } };
    const door = `http://127.0.0.1:${state.control.port}`;

    // A POST without the header is refused, on both routes that write.
    const fail = await fetch(`${door}/fail500`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on: true }),
    });
    expect(fail.status).toBe(401);
    const capture = await fetch(`${door}/captures`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "sans jeton.txt", data: Buffer.from("bonjour").toString("base64") }),
    });
    expect(capture.status).toBe(401);

    // Nothing changed: the door stays off and no file was written.
    const seen = await fetch(`${door}/fail500`);
    expect(seen.status).toBe(200);
    expect(((await seen.json()) as { failing: boolean }).failing).toBe(false);
    expect(
      existsSync(
        join(import.meta.dir, "..", "..", "..", "android", "rehearsal", "out", "captures", "sans jeton.txt"),
      ),
    ).toBe(false);
  });

  test("the door of failure makes the ear answer 500 to an approval, until it is turned off", async () => {
    const state = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "..", "android", "rehearsal", "out", "state.json"), "utf8"),
    ) as { control: { port: number } };
    const doorHeaders = {
      "Content-Type": "application/json",
      "x-rehearsal-token": rig!.server.headers.Authorization.replace(/^Bearer /, ""),
    };
    const projects = (await answer("GET", "/api/projects")).projects as Array<{ id: string; name: string }>;
    const jardin = projects.find((project) => project.name === "Jardin")!;
    const created = (await answer("POST", "/api/sessions", {
      projectId: jardin.id,
      agentType: "claude",
      title: "Essai de panne",
      prompt: "Attends mon accord avant de continuer",
    })) as { session: { id: string } };
    const sessionId = created.session.id;
    await until(
      () => rig!.server.db.listApprovals("pending").some((entry) => entry.sessionId === sessionId),
      "the approval of the session that fails",
    );
    const approval = rig!.server.db.listApprovals("pending").find((entry) => entry.sessionId === sessionId)!;

    // The door on: the ear answers 500 with the words of the rehearsal, and the session still waits.
    const on = await fetch(`http://127.0.0.1:${state.control.port}/fail500`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({ on: true }),
    });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { failing: boolean }).failing).toBe(true);
    const refused = await call("POST", `/api/approvals/${approval.id}/resolve`, { decision: "allow" });
    expect(refused.status).toBe(500);
    expect((((await refused.json()) as { error: string }).error) ?? "").toContain("panne");
    expect(rig!.server.db.getSession(sessionId)?.status).toBe("waiting_approval");

    // The door off: the same answer goes through, and the turn completes.
    const off = await fetch(`http://127.0.0.1:${state.control.port}/fail500`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({ on: false }),
    });
    expect(((await off.json()) as { failing: boolean }).failing).toBe(false);
    const allowed = await call("POST", `/api/approvals/${approval.id}/resolve`, { decision: "allow" });
    expect(allowed.status).toBe(200);
    await until(() => rig!.server.db.getSession(sessionId)?.status === "completed", "the end of the allowed turn");
  });

  test("stop() ends everything and frees the ports", async () => {
    const earPort = rig!.earPort;
    const mainPort = rig!.mainPort;
    await rig!.stop();
    rig = null;

    // The ear answers nothing anymore.
    let refused = false;
    try {
      await fetch(`http://127.0.0.1:${earPort}/api/sessions`);
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);

    // The two ports are free: a listener takes each one and lets it go at once.
    const first = Bun.serve({ port: earPort, fetch: () => new Response("ok") });
    first.stop(true);
    const second = Bun.serve({ port: mainPort, fetch: () => new Response("ok") });
    second.stop(true);
  });
});
