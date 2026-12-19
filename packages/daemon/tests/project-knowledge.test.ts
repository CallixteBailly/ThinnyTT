import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROJECT_KNOWLEDGE_MAX } from "@thinnytt/shared";
import {
  KNOWLEDGE_PARTS,
  SCHEMA_SOURCES_MAX,
  buildBusinessLogicBrief,
  buildDataSchemaBrief,
  givesAwayKey,
  knowledgeDraftRequest,
  listSchemaSources,
  readmeOf,
  readHead,
  schemaLike,
  trimDraft,
} from "../src/project-knowledge";

const made: string[] = [];
const folder = (): string => {
  const path = mkdtempSync(join(tmpdir(), "thinny-knowledge-"));
  made.push(path);
  return path;
};
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("what file tells a schema", () => {
  test.each([
    ["prisma/schema.prisma", true],
    ["packages/db/migrations/0001_init.sql", true],
    ["supabase/migrations/20240101_init.sql", true],
    ["app/models/order.py", true],
    ["src/entity/Order.ts", true],
    ["drizzle/schema.ts", true],
    ["db/schema.ts", true],
    ["schema.graphql", true],
    ["api/protos/order.proto", true],
    ["openapi.yaml", true],
    ["db/schema.rb", true],
    ["src/app/page.tsx", false],
    ["README.md", false],
    ["package.json", false],
    ["src/models/order.test.ts", false],
    ["src/models/__tests__/order.ts", false],
    ["tests/schema.sql", false],
  ])("reads %s as a schema source: %s", (path, expected) => {
    expect(schemaLike(path)).toBe(expected);
  });
});

describe("the schema sources of a folder", () => {
  test("are found where they stand, the shallowest first, and never in what a build or a dependency leaves", () => {
    const root = folder();
    const put = (relative: string, content = "model X {\n  id Int @id\n}\n") => {
      mkdirSync(join(root, relative, ".."), { recursive: true });
      writeFileSync(join(root, relative), content);
    };
    put("packages/db/migrations/a.sql");
    put("prisma/schema.prisma");
    put("prisma/other.prisma");
    put("node_modules/dep/schema.sql");
    put(".git/hooks/x.sql");
    put("dist/db.sql");
    put(".next/cache/query.sql");
    put("src/app/page.tsx", "export default () => null;\n");
    // A folder named like one of the sources of the project, but nested in a dependency: never read.
    put("node_modules/dep/models/line.py");
    put("packages/db/models/line.py");
    expect(listSchemaSources(root)).toEqual([
      "prisma/other.prisma",
      "prisma/schema.prisma",
      "packages/db/migrations/a.sql",
      "packages/db/models/line.py",
    ]);
  });

  test("stop at a ceiling, and a folder that is gone holds none", () => {
    const root = folder();
    for (let index = 0; index < SCHEMA_SOURCES_MAX + 5; index += 1) {
      writeFileSync(join(root, `m${String(index).padStart(2, "0")}.sql`), "CREATE TABLE a (id int);\n");
    }
    expect(listSchemaSources(root)).toHaveLength(SCHEMA_SOURCES_MAX);
    expect(listSchemaSources(join(root, "gone"))).toEqual([]);
  });
});

describe("what the model of the assistant is asked", () => {
  test("reads the head of a file between characters, and finds the README of a folder", () => {
    const root = folder();
    // 4999 letters then an astral character: the cap of 5000 code points keeps the character whole, and one less leaves it out.
    writeFileSync(join(root, "README.md"), `${"a".repeat(4999)}🌍${"b".repeat(5)}`);
    expect(readHead(join(root, "README.md"), 5000)).toBe(`${"a".repeat(4999)}🌍`);
    expect(readHead(join(root, "README.md"), 4999)).toBe("a".repeat(4999));
    // The README is read to its own ceiling of 6000: a file of 5005 code points comes back whole.
    expect(readmeOf(root)).toEqual({ name: "README.md", text: `${"a".repeat(4999)}🌍${"b".repeat(5)}` });
    expect(readHead(join(root, "absent.md"), 10)).toBeNull();
    const bare = folder();
    expect(readmeOf(bare)).toBeNull();
    writeFileSync(join(bare, "Readme.md"), "# Titre\n");
    // The name told is the first of the list the folder answers, so a case-insensitive disk may say README.md.
    expect(readmeOf(bare)?.text).toBe("# Titre\n");
  });

  test("a draft is cut to its ceiling without halving a character, freed of its fence, and empty when it says nothing", () => {
    const long = `${"a".repeat(PROJECT_KNOWLEDGE_MAX)}🌍${"b".repeat(5)}`;
    const cut = trimDraft(long);
    expect(Array.from(cut).length).toBe(PROJECT_KNOWLEDGE_MAX);
    expect(cut.endsWith("a")).toBe(true);
    expect(trimDraft("```markdown\n## Règles\n\nUn client commande.\n```\n")).toBe("## Règles\n\nUn client commande.");
    // The console writes no em dash: a draft of the model loses the ones it wrote.
    expect(trimDraft("# ThinnyTT \u2014 Logique\n\nUn client \u2014 commande.")).toBe("# ThinnyTT - Logique\n\nUn client - commande.");
    expect(trimDraft("Une plage de 1 à 2\u2013h garde son demi-cadratin.")).toBe("Une plage de 1 à 2\u2013h garde son demi-cadratin.");
    expect(trimDraft("  \n")).toBe("");
    expect(trimDraft("Texte court.")).toBe("Texte court.");
  });

  test("asks the business logic in the language of the console, from the folder and the analysis, and nothing else", () => {
    const request = knowledgeDraftRequest(
      "businessLogic",
      {
        name: "wag3s-b2b",
        description: "Comptabilité B2B",
        readme: { name: "README.md", text: "# wag3s\n\nLa facturation des comptes B2B." },
        docs: ["docs/accounting.md"],
        schemas: [{ path: "prisma/schema.prisma", content: "model Invoice {\n  id String @id\n}\n" }],
        modules: ["app", "lib"],
        edges: [{ from: "app", to: "lib", weight: 4 }],
        entities: [{ name: "Invoice", kind: "class", file: "lib/invoice.ts" }],
        relations: [{ from: "Invoice", to: "Line", kind: "reference" }],
        stack: { languages: [{ language: "TypeScript", files: 120 }], tools: [{ name: "Next.js", kind: "framework" }] },
      },
      "fr",
    );
    expect(request.maxTokens).toBeGreaterThan(0);
    expect(request.system).toContain("business logic");
    expect(request.system).toContain("français");
    expect(request.system).not.toContain("schema of the project");
    for (const expected of ["wag3s-b2b", "Comptabilité B2B", "La facturation des comptes B2B.", "docs/accounting.md", "prisma/schema.prisma", "lib/invoice.ts", "app -> lib (4)"]) {
      expect(request.user).toContain(expected);
    }
    const english = knowledgeDraftRequest(
      "dataSchema",
      { name: "p", description: null, readme: null, docs: [], schemas: [], modules: [], edges: [], entities: [], relations: [], stack: { languages: [], tools: [] } },
      "en",
    );
    expect(english.system).toContain("schema of the project");
    expect(english.system).toContain("English");
    expect(english.user).toContain("No schema source");
    expect(english.user).not.toContain("wag3s-b2b");
  });

  test("names two parts of knowledge, and two alone", () => {
    expect([...KNOWLEDGE_PARTS]).toEqual(["businessLogic", "dataSchema"]);
  });
});

describe("the two blocks of an order", () => {
  test("go before the order once written, and leave it as it is without text", () => {
    expect(buildBusinessLogicBrief("", "Ajoute un bouton.")).toBe("Ajoute un bouton.");
    expect(buildDataSchemaBrief("  ", "Ajoute un bouton.")).toBe("Ajoute un bouton.");
    const logic = buildBusinessLogicBrief("Un client commande.", "Ajoute un bouton.");
    expect(logic.startsWith("[ThinnyTT business logic]")).toBe(true);
    expect(logic).toContain("What the project does, as its owner wrote it.");
    expect(logic.endsWith("\n\nAjoute un bouton.")).toBe(true);
    const schema = buildDataSchemaBrief("Invoice a des Lines.", "Ajoute un bouton.");
    expect(schema.startsWith("[ThinnyTT project schema]")).toBe(true);
    expect(schema).toContain("Invoice a des Lines.");
    expect(schema).toContain("[/ThinnyTT project schema]");
  });
});

describe("the guard of the two texts of knowledge", () => {
  test("refuses a key as its issuer writes it, a password in an address, and a value given to a word of credential", () => {
    for (const text of [
      "La cle API est sk-abcdefghijklmnopqrstuvwxyz0123456789",
      `token: ghp_${"a1B2c3D4e5F6".repeat(3)}`,
      "DATABASE_URL=postgres://admin:S3cret@db.internal:5432/app",
      "password: hunter2",
      "mot de passe : S3cret2024",
      "the password is hunter2hunter2hunter2",
      "STRIPE=sk_live_51H8xYz2KqL9mN0pQ3rR4sS5tT6u",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r",
      `cle privee: ${"0a1b2c3d4e5f".repeat(6)}`,
      "secret: 123456",
      // The identifier of Amazon is that of its own documentation, written in two parts so that no key sits whole in this file.
      `AKIA${"IOSFODNN7EXAMPLE"}`,
    ]) {
      expect(givesAwayKey(text)).toBe(true);
    }
  });

  test("lets a schema name its tables and its columns, and a text say how a password is kept", () => {
    for (const text of [
      "password: string",
      "password varchar(255) NOT NULL",
      "oauth2_access_tokens: id, user_id, token",
      "COLLATE utf8mb4_unicode_520_ci",
      "i18n_translation_keys, 20240101000000_add_users",
      "Le mot de passe est hashé avec bcrypt.",
      "token: 401 Unauthorized",
      "token_expiry: 3600",
      "commit 3d2b1c0a9f8e7d6c5b4a39281706f5e4d3c2b1a0",
      "api_key: text, api_key_hash: bytea",
      "Un client commande, la TVA se calcule au taux du pays de livraison.",
    ]) {
      expect(givesAwayKey(text)).toBe(false);
    }
  });
});
