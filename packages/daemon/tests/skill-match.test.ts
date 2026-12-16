import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildSkillIndex,
  foldText,
  requestTokens,
  selectSkills,
  stemWord,
  type SkillCatalogueEntry,
} from "../src/skill-match";
import { SkillBase, buildSkillsBrief, findOnPath, loadSkillBase, resolveSkillBaseDir, sourceReady } from "../src/skill-base";

const FIXTURE: SkillCatalogueEntry[] = [
  {
    name: "tdd-workflow",
    description:
      "Test-driven development workflow: write a failing test first, implement the smallest change to green, then refactor. Use when writing a new feature or fixing a bug.",
  },
  {
    name: "security-review",
    description:
      "Security review of a diff or a whole module: authentication, authorization, injection, secrets, dependencies.",
  },
  {
    name: "react-testing",
    description: "Testing React components with React Testing Library, Vitest and Jest: hooks, rendering, coverage.",
  },
  {
    name: "redis-patterns",
    description:
      "Redis data structure patterns, caching strategies, distributed locks, rate limiting, pub/sub, and connection pooling.",
  },
  {
    name: "bun-runtime",
    description:
      "Bun as runtime, package manager, bundler, and test runner. When to choose Bun vs Node, migration notes, and Vite integration.",
  },
];

const index = buildSkillIndex(FIXTURE);

describe("Skill selection", () => {
  test("words are folded, singularized and mapped from French", () => {
    expect(foldText("Sécurité, Révues & Connexion")).toBe("securite revues connexion");
    expect(stemWord("tests")).toBe("test");
    expect(stemWord("vulnerabilities")).toBe("vulnerability");
    expect(stemWord("logging")).toBe("log");
    expect(stemWord("business")).toBe("business");
    expect(requestTokens("Fais une revue de sécurité du code, stp")).toEqual(["review", "security", "secure", "code"]);
    expect(requestTokens("corrige les bugs de la base de données")).toEqual(["fix", "bug", "database"]);
    expect(requestTokens("Bonjour, comment vas-tu ?")).toEqual([]);
  });

  test("the everyday work told in French finds the words its skills are written with", () => {
    const tokens = requestTokens("Rédige un courrier de relance poli pour un client");
    for (const word of ["draft", "email", "follow", "reminder", "client", "customer"]) expect(tokens).toContain(word);
    expect(requestTokens("prépare la facture et le devis du client")).toEqual(
      expect.arrayContaining(["invoice", "quote", "estimate", "client"]),
    );
  });

  test("the skill holding the vocabulary of the order comes first", () => {
    const names = selectSkills(index, "Fais une revue de sécurité de ce module").map((skill) => skill.name);
    expect(names[0]).toBe("security-review");
    expect(names).toEqual(["security-review"]);
  });

  test("a named skill is chosen over a described one", () => {
    const names = selectSkills(index, "Écris des tests pour le composant React").map((skill) => skill.name);
    expect(names).toEqual(["react-testing"]);
  });

  test("an order outside the catalogue selects nothing", () => {
    expect(selectSkills(index, "Quelle est la météo à Rennes ?")).toEqual([]);
    expect(selectSkills(index, "Résume ce document")).toEqual([]);
    expect(selectSkills(index, "")).toEqual([]);
  });

  test("one common word alone selects nothing, one rare word in a name does", () => {
    expect(selectSkills(index, "Teste")).toEqual([]);
    expect(selectSkills(index, "code")).toEqual([]);
    expect(selectSkills(index, "redis").map((skill) => skill.name)).toEqual(["redis-patterns"]);
  });

  test("the number of skills is capped", () => {
    const many = buildSkillIndex(
      Array.from({ length: 6 }, (_, rank) => ({
        name: `reviewer-${rank}`,
        description: "Security review of code and dependencies.",
      })),
    );
    expect(selectSkills(many, "security review of the code")).toHaveLength(3);
    expect(selectSkills(many, "security review of the code", { limit: 1 })).toHaveLength(1);
  });

  test("a skill named in the order goes first, even when its words alone would select nothing", () => {
    const first = selectSkills(index, "Applique la compétence tdd-workflow, sans rien modifier")[0]!;
    expect(first.name).toBe("tdd-workflow");
    expect(first.coverage).toBe(1);
    // Several names, in the order they are written; the other skills follow.
    const names = selectSkills(index, "redis-patterns for the cache, and api security").map((skill) => skill.name);
    expect(names).toEqual(["redis-patterns", "security-review"]);
    // A name made of words the order drops is still a name: "workflow" is a stop word.
    expect(selectSkills(index, "redis-patterns")).toMatchObject([{ name: "redis-patterns", coverage: 1 }]);
  });
});

describe("Bundled skill base", () => {
  const repoSkills = resolve(import.meta.dir, "..", "..", "..", "skills");
  // A PATH without any tool: the sources needing one are then not ready.
  const base = new SkillBase(repoSkills, () => "/thinny-nothing-on-this-path");

  test("every source of the repository is found, with its licence file and what it needs", () => {
    expect(resolveSkillBaseDir({})).toBe(repoSkills);
    expect(base.available).toBe(true);
    const sources = base.sources();
    expect(sources.map((source) => source.id)).toEqual([
      "archify",
      "ecc",
      "expo",
      "open-design",
      "openviking",
      "prisma",
      "rea",
      "skills-cli",
      "vercel",
      "weknora",
    ]);
    expect(sources.find((source) => source.id === "ecc")).toMatchObject({ name: "ECC", license: "MIT", count: 293, requirement: null });
    expect(sources.find((source) => source.id === "open-design")).toMatchObject({
      license: "Apache-2.0",
      count: 169,
      requirement: { tools: ["od"], install: null, optional: true, ignoreSystem: true },
      mcp: { name: "open-design", command: "od", args: ["mcp", "--daemon-url", "http://127.0.0.1:7456"] },
    });
    expect(sources.find((source) => source.id === "openviking")?.mcp).toMatchObject({
      command: "node",
      args: [resolve(repoSkills, "openviking", "servers", "mcp-proxy.mjs")],
    });
    for (const source of sources) {
      expect(source.repository).toMatch(/^https:\/\/github\.com\//);
      expect(["MIT", "Apache-2.0"]).toContain(source.license);
      expect(source.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(existsSync(join(repoSkills, source.id, "LICENSE"))).toBe(true);
    }
    const { skills } = base.load();
    expect(skills.length).toBe(sources.reduce((sum, source) => sum + source.count, 0));
    expect(skills.length).toBeGreaterThan(470);
    for (const skill of skills) {
      expect(sources.some((source) => source.id === skill.source)).toBe(true);
      expect(skill.description.length).toBeGreaterThan(0);
      expect(skill.description).not.toMatch(/[\u2013\u2014]/);
      expect(skill.file).toBe(resolve(skill.dir, "SKILL.md"));
    }
    expect(new Set(skills.map((skill) => skill.name)).size).toBe(skills.length);
    expect(base.find("tdd-workflow")).toMatchObject({ source: "ecc", file: resolve(repoSkills, "ecc", "tdd-workflow", "SKILL.md") });
    expect(base.find("no-such-skill")).toBeNull();
  });

  test("a missing folder gives an empty base", () => {
    expect(new SkillBase("").available).toBe(false);
    expect(new SkillBase("").list()).toEqual([]);
    expect(new SkillBase("").select("security review")).toEqual([]);
    expect(new SkillBase("").sources()).toEqual([]);
    expect(loadSkillBase(resolve(import.meta.dir, "fixtures", "no-skills"))).toEqual({ sources: [], skills: [] });
    expect(resolveSkillBaseDir({ THINNY_SKILLS_DIR: "/tmp/elsewhere" }, "/usr/bin/bun")).toBe("/tmp/elsewhere");
  });

  test("a source is ready when it needs nothing or one of its tools is on the PATH; the od of the system is not OpenDesign", () => {
    expect(base.sources().map((source) => [source.id, source.ready])).toEqual([
      ["archify", false],
      ["ecc", true],
      ["expo", true],
      ["open-design", true],
      ["openviking", false],
      ["prisma", true],
      ["rea", false],
      ["skills-cli", true],
      ["vercel", true],
      ["weknora", false],
    ]);
    const bin = mkdtempSync(join(tmpdir(), "thinny-skill-path-"));
    try {
      for (const tool of ["node", "npx", "weknora"]) writeFileSync(join(bin, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const tooled = new SkillBase(repoSkills, () => `${bin}:/usr/bin:/bin`);
      expect(tooled.sources().map((source) => [source.id, source.ready])).toEqual([
        ["archify", true],
        ["ecc", true],
        ["expo", true],
        ["open-design", true],
        ["openviking", false],
        ["prisma", true],
        ["rea", true],
        ["skills-cli", true],
        ["vercel", true],
        ["weknora", true],
      ]);
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
    // The system ships an `od`; it is not the daemon of OpenDesign.
    expect(findOnPath("od", "/usr/bin:/bin")).toBe("/usr/bin/od");
    expect(findOnPath("od", "/usr/bin:/bin", true)).toBeNull();
    expect(findOnPath("nothing-here", "/usr/bin:/bin")).toBeNull();
    expect(sourceReady(null, "")).toBe(true);
    expect(sourceReady({ tools: [], install: null, optional: false }, "")).toBe(false);
    expect(sourceReady({ tools: ["od"], install: null, optional: false, ignoreSystem: true }, "/usr/bin")).toBe(false);
  });

  test("the automatic choice only calls the sources that are ready; a skill named in the order goes whatever its source", () => {
    const diagram = "fais un diagramme de l'architecture du daemon";
    expect(base.select(diagram).some((skill) => skill.source === "archify")).toBe(false);
    // A skill whose tool is missing does not come even when the order is plainly about it.
    expect(base.select("mets cette tâche sur le kanban ov-kanban").map((skill) => skill.name)).toEqual(["ov-kanban"]);
    expect(Array.from(base.missingTools(base.select("mets cette tâche sur le kanban ov-kanban")))).toEqual([
      ["ov-kanban", ["openviking-server", "openviking", "ov"]],
    ]);
    // The same order, once the tools are there.
    const bin = mkdtempSync(join(tmpdir(), "thinny-skill-path-"));
    try {
      for (const tool of ["node", "npx"]) writeFileSync(join(bin, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const tooled = new SkillBase(repoSkills, () => bin);
      expect(tooled.select(diagram)[0]).toMatchObject({ source: "archify", name: "archify" });
      expect(tooled.select("explique cette pull request avec un diagramme")[0]).toMatchObject({ source: "archify", name: "archify-pr" });
      expect(tooled.select("décompile cette application Electron")[0]).toMatchObject({ source: "rea", name: "reverse-engineer-anything" });
      expect(tooled.select("fais une revue de design de cette page")[0]).toMatchObject({ source: "open-design", name: "design-review" });
      expect(tooled.missingTools(tooled.select(diagram))).toEqual(new Map());
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  test("a name two sources share is told apart by its source", () => {
    expect(base.find("frontend-slides")).toMatchObject({ name: "frontend-slides", source: "ecc" });
    expect(base.find("open-design/frontend-slides")).toMatchObject({ name: "open-design/frontend-slides", source: "open-design" });
    expect(base.resolve("open-design/frontend")?.name).toBe("open-design/frontend-slides");
    expect(base.resolve("frontend-slides")?.source).toBe("ecc");
    expect(base.search("frontend-slides").map((skill) => skill.name)).toEqual(["frontend-slides", "open-design/frontend-slides"]);
  });

  test("a search typed in French finds the English skills, and a word without a subject finds none", () => {
    const names = (query: string) => base.search(query).map((skill) => skill.name);
    expect(names("sécurité")).toContain("security-review");
    // The skills named after the word come before those that only mention it.
    const secured = names("sécurité");
    expect(secured.slice(0, 10)).toEqual([
      "defi-amm-security",
      "django-security",
      "laravel-security",
      "llm-trading-agent-security",
      "perl-security",
      "quarkus-security",
      "security-bounty-hunter",
      "security-review",
      "security-scan",
      "springboot-security",
    ]);
    expect(secured).toHaveLength(23);
    expect(names("security review").slice(0, 2)).toEqual(["security-review", "django-security"]);
    expect(names("revue sécurité")[0]).toBe("security-review");
    expect(names("Sécurité de l\u0027API")).toContain("security-review");
    expect(names("dépendances").length).toBeGreaterThan(0);
    expect(names("conteneurs")).toContain("docker-patterns");
    expect(names("internationalisation")).toEqual(["i18n-sync"]);
    expect(names("redis")).toContain("redis-patterns");
    expect(names("  ")).toHaveLength(base.list().length);
    expect(names("zzzz-inconnu")).toEqual([]);
    expect(names("plan")).toEqual([]);
  });

  test("the brief names the skills, gives their files and keeps the order last", () => {
    const skills = base.select("revue de sécurité du code");
    expect(skills.length).toBeGreaterThan(0);
    const brief = buildSkillsBrief(skills.map((skill) => base.find(skill.name)!), "Vérifie ce module");
    expect(brief.startsWith("[ThinnyTT skills]\n")).toBe(true);
    expect(brief).toContain(`1. ${skills[0]!.name}: `);
    expect(brief).toContain(`SKILL.md: ${resolve(repoSkills, "ecc", skills[0]!.name, "SKILL.md")}`);
    expect(brief).toContain("[/ThinnyTT skills]");
    expect(brief.endsWith("\n\nVérifie ce module")).toBe(true);
    expect(brief).not.toMatch(/[\u2013\u2014]/);
  });

  // Orders written the way the user writes them, with the skill each one must call. A vague order
  // or small talk must call none.
  const ORDERS: Array<readonly [order: string, accepted: readonly string[]]> = [
    ["Fais une revue de sécurité de ce module", ["security-review"]],
    // A second subject must not push the first skill out for skills that merely list more synonyms.
    ["Fais une revue de sécurité de ce module, puis corrige", ["security-review"]],
    ["audit the security of the payment service", ["security-review", "security-scan"]],
    ["vérifie les dépendances vulnérables", ["quarkus-security", "springboot-security", "security-review", "security-scan"]],
    ["Ajoute une connexion OAuth à l'API", ["security-review", "api-design", "x-api", "laravel-security"]],
    ["Corrige le bug dans le paiement", ["tdd-workflow", "orch-fix-defect"]],
    ["fix the failing test in the checkout flow", ["tdd-workflow", "orch-fix-defect"]],
    ["Écris des tests pour le composant React", ["react-testing"]],
    ["write unit tests for the Vue component", ["vue-patterns"]],
    ["relis ce code Python et dis-moi ce qui ne va pas", ["python-patterns", "python-testing", "security-review"]],
    ["Passe le projet de npm à Bun", ["bun-runtime"]],
    ["how do I run tests with bun?", ["bun-runtime"]],
    ["Applique la compétence tdd-workflow à cette question", ["tdd-workflow"]],
    // The plugins of the base: open-design needs nothing, the others wait for their tool (this PATH has none).
    ["fais une revue de design de cette page", ["design-review"]],
    ["rédige un brief de design pour l'appli", ["design-brief"]],
    ["crée une vidéo animée", ["video-hyperframes", "chat-motion-overlay", "remotion"]],
    ["mets cette tâche sur le kanban", []],
    ["fais une présentation", []],
    ["Ajoute un cache Redis", ["redis-patterns"]],
    ["add rate limiting to the API", ["redis-patterns", "api-design"]],
    ["Optimise les requêtes ClickHouse", ["clickhouse-io"]],
    ["setup Pi-hole on my home server", ["homelab-pihole-dns"]],
    ["mets en place l'internationalisation de l'application", ["i18n-sync"]],
    ["traduis l'application en anglais", ["i18n-sync"]],
    ["vérifie l'accessibilité de la page", ["frontend-a11y", "accessibility"]],
    ["dockerise l'application", ["docker-patterns"]],
    ["how do I deploy with docker compose?", ["docker-patterns"]],
    ["mets en place CI pour le dépôt GitHub", ["github-ops"]],
    ["écris un article de blog", ["article-writing"]],
    ["analyse la latence du service", ["latency-critical-systems"]],
    ["Trouve les vulnérabilités de l'API Django", ["django-security", "security-review", "security-scan"]],
    ["rédige un plan pour la nouvelle fonctionnalité", []],
    ["Corrige les erreurs du build Gradle", []],
    // Writing the README calls the documentation skill since "rédige" is read as "draft".
    ["rédige le README", ["doc"]],
    ["Quel est le statut des sessions ?", []],
    ["Bonjour", []],
    ["Résume ce document", []],
    ["ouvre Chrome", []],
    // A train is not a training.
    ["réserve un billet de train pour demain", []],
    ["book a train ticket to Lyon", []],
    // Asking for a skill, in French as in English, calls the one that knows how to look for one.
    ["Trouve une compétence pour les animations React", ["find-skills"]],
    ["trouve-moi une compétence pour gérer les dates", ["find-skills"]],
    ["Installer une compétence pour Prisma", ["find-skills"]],
    ["find a skill for react animations", ["find-skills"]],
  ];

  test("real orders call the expected skill, and idle talk calls none", () => {
    const misses: string[] = [];
    for (const [order, accepted] of ORDERS) {
      const names = base.select(order).map((skill) => skill.name);
      const ok = accepted.length === 0 ? names.length === 0 : names.some((name) => accepted.includes(name));
      if (!ok) misses.push(`${order} -> [${names.join(", ")}] attendu l'un de [${accepted.join(", ")}]`);
    }
    console.log(`[skill orders] ${ORDERS.length - misses.length}/${ORDERS.length} orders answered as expected`);
    for (const miss of misses) console.log(`[skill orders] MISS ${miss}`);
    expect(misses).toEqual([]);
  });
});
