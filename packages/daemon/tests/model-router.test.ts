import { describe, expect, test } from "bun:test";
import {
  classifyReplyPath,
  resolveModels,
  resolveReplyPath,
  type LlmClassifyFallback,
  type ReplyPath,
} from "../src/model-router";

function paths(texts: readonly string[]): ReplyPath[] {
  return texts.map((text) => classifyReplyPath(text).path);
}

function allFast(texts: readonly string[]): boolean {
  return paths(texts).every((path) => path === "fast");
}

function allDeep(texts: readonly string[]): boolean {
  return paths(texts).every((path) => path === "deep");
}

describe("classifyReplyPath, the two lanes of a reply", () => {
  test("greetings, thanks and bare agreements take the fast lane", () => {
    expect(
      allFast([
        "Bonjour",
        "Salut Thinny !",
        "hello",
        "hey, tu es là ?",
        "Merci beaucoup",
        "merci, c'est parfait",
        "thanks",
        "oui",
        "Non",
        "ok",
        "OK !",
        "d'accord",
        "ça marche",
        "vas-y",
        "yes",
        "no",
        "go",
        "entendu",
      ]),
    ).toBe(true);
  });

  test("small talk and short low-complexity questions take the fast lane", () => {
    expect(
      allFast([
        "Comment ça va ?",
        "Comment vas-tu ?",
        "how are you?",
        "Raconte-moi une histoire",
        "Qu'est-ce que tu en penses ?",
        "Tu fais quoi là ?",
        "what is your favorite color",
      ]),
    ).toBe(true);
  });

  test("weather, time and jokes take the fast lane", () => {
    expect(
      allFast([
        "Quel temps fait-il à Rennes ?",
        "Météo demain matin",
        "weather in Paris",
        "Quelle heure est-il ?",
        "quelle date on est",
        "what time is it",
        "Raconte-moi une blague",
        "fais-moi rire",
        "tell me a joke",
      ]),
    ).toBe(true);
  });

  test("the existing commands stay on the fast lane, with their task attached", () => {
    expect(
      allFast([
        "Statut",
        "status",
        "Lance Claude Code sur ThinnyTT pour corriger le style",
        "Démarre Claude",
        "start claude on my project",
        "Valide",
        "Refuse",
        "Stop",
        "Liste les projets",
        "Montre les sessions",
        "continue la session backend : relance les tests",
        "Ferme la session hermes",
        "Archive la session blog",
        "/status",
        "/tasks",
      ]),
    ).toBe(true);
  });

  test("code, architecture and reasoning take the deep lane", () => {
    expect(
      allDeep([
        "Écris une fonction TypeScript qui parse ce JSON",
        "Pourquoi ce bug de reconnaissance vocale revient à chaque fois ?",
        "Explique-moi l'architecture du démon",
        "Compare les deux approches de migration SQLite",
        "Refactore le module git, il est mal structuré",
        "analyze this stack trace and find the root cause",
        "design a caching strategy for the orchestrator",
        "Écris un plan d'action étape par étape pour la refonte",
        "Quel algorithme trierait ces sessions sans tout charger en mémoire ?",
      ]),
    ).toBe(true);
  });

  test("a long multi-step briefing takes the deep lane even as a command", () => {
    const longBrief = [
      "Lance Claude Code sur ThinnyTT pour analyser l'architecture du démon :",
      " commence par le routage des événements, puis la base de données,",
      " puis les connecteurs externes, et écris pour chaque partie ce qui manque,",
      " ce qui est dupliqué, ce qui devrait bouger, et dans quel ordre.",
      " Termine par un plan de refonte en cinq étapes avec les risques.",
    ].join("");
    expect(longBrief.length).toBeGreaterThanOrEqual(240);
    expect(classifyReplyPath(longBrief).path).toBe("deep");
  });

  test("a medium text nothing knows about is deep, and says it is unsure", () => {
    const words = Array.from({ length: 20 }, (_, i) => `mot${i}`).join(" ");
    const decision = classifyReplyPath(words);
    expect(decision.path).toBe("deep");
    expect(decision.confidence).toBe("low");
  });

  test("the decision carries an intent and a measured latency under 50 ms", () => {
    const decision = classifyReplyPath("Bonjour");
    expect(decision.intent).toBe("greeting");
    expect(decision.via).toBe("heuristic");
    expect(decision.classifyMs).toBeGreaterThanOrEqual(0);
    expect(decision.classifyMs).toBeLessThan(50);

    const samples = [
      "Statut",
      "Lance Claude Code sur ThinnyTT",
      "Écris une fonction qui valide un UUID",
      "Quel temps fait-il à Rennes ?",
      "Analyse l'architecture du démon et propose une refonte complète, étape par étape",
    ];
    const started = performance.now();
    for (let round = 0; round < 200; round += 1) {
      for (const sample of samples) classifyReplyPath(sample);
    }
    const perCall = (performance.now() - started) / (200 * samples.length);
    expect(perCall).toBeLessThan(50);
  });
});

describe("resolveModels, the one place the two model names come from", () => {
  test("the settings model stays the deep model, and each provider lends a light default", () => {
    expect(resolveModels({ providerId: "anthropic", model: "claude-sonnet-4-6" })).toEqual({
      fastModel: "claude-haiku-4-5",
      deepModel: "claude-sonnet-4-6",
    });
    expect(resolveModels({ providerId: "openai", model: "gpt-5.4-mini" })).toEqual({
      fastModel: "gpt-4o-mini",
      deepModel: "gpt-5.4-mini",
    });
    expect(resolveModels({ providerId: "zai-coding-plan", model: "glm-5.3-flash" })).toEqual({
      fastModel: "glm-4.5-air",
      deepModel: "glm-5.3-flash",
    });
  });

  test("a provider without a known light model keeps one model for both lanes", () => {
    expect(resolveModels({ providerId: "mistral", model: "mistral-large" })).toEqual({
      fastModel: "mistral-large",
      deepModel: "mistral-large",
    });
  });

  test("the environment overrides both lanes", () => {
    expect(
      resolveModels({
        providerId: "anthropic",
        model: "claude-sonnet-4-6",
        env: { THINNY_FAST_MODEL: "claude-haiku-4-5-20251001", THINNY_DEEP_MODEL: "claude-opus-4-6" },
      }),
    ).toEqual({ fastModel: "claude-haiku-4-5-20251001", deepModel: "claude-opus-4-6" });
  });
});

describe("resolveReplyPath, heuristics first, a short model call only when unsure", () => {
  const unsure = Array.from({ length: 20 }, (_, i) => `mot${i}`).join(" ");

  test("a confident heuristic decides alone, without the model", async () => {
    const fallback: LlmClassifyFallback = {
      enabled: true,
      ask: async () => {
        throw new Error("the model must not be called for a confident text");
      },
    };
    await expect(resolveReplyPath("Bonjour", fallback)).resolves.toMatchObject({
      path: "fast",
      via: "heuristic",
    });
  });

  test("an unsure text asks the model one short question and follows its answer", async () => {
    const fallback: LlmClassifyFallback = {
      enabled: true,
      ask: async (_system, user) => {
        expect(user).toContain(unsure.slice(0, 20));
        return "fast";
      },
    };
    await expect(resolveReplyPath(unsure, fallback)).resolves.toMatchObject({
      path: "fast",
      via: "llm",
    });
  });

  test("the fallback stays off unless it is asked for", async () => {
    const fallback: LlmClassifyFallback = {
      enabled: false,
      ask: async () => {
        throw new Error("must not be called");
      },
    };
    await expect(resolveReplyPath(unsure, fallback)).resolves.toMatchObject({
      path: "deep",
      via: "heuristic",
    });
  });

  test("an answer that says neither fast nor deep, a failure, or a timeout keeps the heuristic", async () => {
    const garbage: LlmClassifyFallback = { enabled: true, ask: async () => "peut-être" };
    await expect(resolveReplyPath(unsure, garbage)).resolves.toMatchObject({ path: "deep", via: "heuristic" });

    const failing: LlmClassifyFallback = {
      enabled: true,
      ask: async () => {
        throw new Error("provider down");
      },
    };
    await expect(resolveReplyPath(unsure, failing)).resolves.toMatchObject({ path: "deep", via: "heuristic" });

    const slow: LlmClassifyFallback = {
      enabled: true,
      timeoutMs: 5,
      ask: () => new Promise((resolve) => setTimeout(() => resolve("fast"), 100)),
    };
    await expect(resolveReplyPath(unsure, slow)).resolves.toMatchObject({ path: "deep", via: "heuristic" });
  });
});
