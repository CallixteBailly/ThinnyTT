import { afterEach, describe, expect, test } from "bun:test";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the model of a turn", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });
  const run = async (sessionId: string, order: string) => {
    const { turnPromise } = server!.orchestrator.sendMessageToSession(sessionId, order);
    await turnPromise;
    return server!.adapters.claude!.turns.at(-1)!;
  };

  test("a tag at the head names the stage: the agent reads the order without it, with the model of the stage", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    server.db.setProjectStageModels(record.id, { claude: { review: "opus" } });
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });

    const tagged = await run(session.id, "#revue Lis le diff de la branche");
    expect(tagged.model).toBe("opus");
    expect(tagged.prompt).toContain("Lis le diff de la branche");
    expect(tagged.prompt).not.toContain("#revue");
    const messages = server.db.listMessages(session.id);
    expect(messages.find((message) => message.role === "user")?.content).toBe("#revue Lis le diff de la branche");
    expect(messages.some((message) => message.role === "system" && message.content === "Stage: review, model: opus")).toBe(true);

    // No tag and no model for the stage read in the words: the turn starts as before.
    const plain = await run(session.id, "Ajoute un bouton.");
    expect(plain.model).toBeNull();
    expect(plain.prompt.endsWith("Ajoute un bouton.")).toBe(true);

    // A stage without a model changes nothing and leaves no note.
    const other = await run(session.id, "#plan Découpe le travail");
    expect(other.model).toBeNull();
    expect(other.prompt).toContain("Découpe le travail");
    expect(server.db.listMessages(session.id).filter((message) => message.content.startsWith("Stage: "))).toHaveLength(1);
  });

  test("the words of an order without a tag name the stage too: its model runs and the note is left", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    server.db.setProjectStageModels(record.id, { claude: { review: "opus" } });
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "Words" });

    const turn = await run(session.id, "Relis le diff de la branche");
    expect(turn.model).toBe("opus");
    const notes = server.db.listMessages(session.id).filter((message) => message.content.startsWith("Stage: "));
    expect(notes.map((note) => note.content)).toEqual(["Stage: review, model: opus"]);
  });

  test("a recovered order is read on the order the owner typed: the word plan of its brief names no stage", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    server.db.setProjectStageModels(record.id, { claude: { plan: "sonnet" } });
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "Cut" });

    // The daemon runs the order again after the usage limit was reached: its brief says "plan".
    const { turnPromise } = server.orchestrator.sendMessageToSession(session.id, "Ajoute un bouton.", { recovery: "quota" });
    await turnPromise;
    const turn = server.adapters.claude!.turns.at(-1)!;
    expect(turn.prompt).toContain("the usage limit of the plan was reached");
    expect(turn.prompt.endsWith("Ajoute un bouton.")).toBe(true);
    expect(turn.model).toBeNull();
    expect(server.db.listMessages(session.id).filter((message) => message.content.startsWith("Stage: "))).toHaveLength(0);
  });

  test("a specialist stands between the stage and the session: the stage beats it, and it runs alone when the stage has no model", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    server.db.setProjectStageModels(record.id, { claude: { review: "opus" } });
    const specialist = server.db.createSpecialist({
      slug: "brand",
      name: "Branding",
      domain: "Logos",
      triggers: ["logo", "branding", "vector"],
      skills: [],
      runtime: null,
      model: "",
      tier: "fast",
      createdFrom: "",
    });
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "Brand" });
    server.db.setSessionSpecialistId(session.id, specialist.id);

    // The stage is the most precise choice of the owner: its model runs, not the one of the tier.
    const review = await run(session.id, "#revue Lis le diff de la branche");
    expect(review.model).toBe("opus");

    // No model for the stage read here: the specialist starts with the one of its tier, no note.
    const plain = await run(session.id, "Ajoute un bouton.");
    expect(plain.model).toBe("haiku");
    const notes = server.db.listMessages(session.id).filter((message) => message.content.startsWith("Stage: "));
    expect(notes.map((note) => note.content)).toEqual(["Stage: review, model: opus"]);
  });
});
