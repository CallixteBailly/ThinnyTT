import { describe, expect, test } from "bun:test";
import { memoryImportNote } from "../src/components/MemoryRulesPanel";

describe("the note that says what an import of the memory did", () => {
  test("gives the counts alone when no project is involved", () => {
    expect(memoryImportNote("fr", { added: 2, skipped: 1 })).toBe("2 ajoutés, 1 filtré.");
    // An export imported again into the base it came from adds nothing, and says how many notes were already there.
    expect(memoryImportNote("fr", { added: 0, skipped: 0, kept: 12 })).toBe("0 ajoutés, 0 filtrés. 12 déjà là.");
    expect(memoryImportNote("fr", { added: 1, skipped: 0 })).toBe("1 ajouté, 0 filtrés.");
    expect(
      memoryImportNote("en", { added: 0, skipped: 0, kept: 1, projects: { restored: [], unknown: [] } }),
    ).toBe("0 added, 0 filtered. 1 already there.");
    expect(memoryImportNote("en", { added: 0, skipped: 3, projects: { restored: [], unknown: [] } })).toBe(
      "0 added, 3 filtered.",
    );
  });

  test("names the projects that got their notes back", () => {
    expect(
      memoryImportNote("fr", {
        added: 3,
        skipped: 0,
        projects: { restored: [{ id: "a", name: "alpha", added: 2 }], unknown: [] },
      }),
    ).toBe("3 ajoutés, 0 filtrés. 2 notes de projet remises sur alpha.");
    expect(
      memoryImportNote("fr", {
        added: 1,
        skipped: 0,
        projects: { restored: [{ id: "a", name: "alpha", added: 1 }], unknown: [] },
      }),
    ).toBe("1 ajouté, 0 filtrés. 1 note de projet remise sur alpha.");
    expect(
      memoryImportNote("en", {
        added: 3,
        skipped: 0,
        projects: {
          restored: [
            { id: "a", name: "alpha", added: 1 },
            { id: "b", name: "beta", added: 1 },
          ],
          unknown: [],
        },
      }),
    ).toBe("3 added, 0 filtered. 2 project notes put back on alpha and beta.");
  });

  test("names the projects that are not here, whose notes were left out", () => {
    const projects = {
      restored: [{ id: "a", name: "alpha", added: 1 }],
      unknown: [{ name: "delta", path: "/tmp/delta", notes: 2 }],
    };
    expect(memoryImportNote("fr", { added: 1, skipped: 0, projects })).toBe(
      "1 ajouté, 0 filtrés. 1 note de projet remise sur alpha. 2 notes non importées : leur projet n'est pas ici (delta).",
    );
    expect(
      memoryImportNote("en", {
        added: 0,
        skipped: 0,
        projects: { restored: [], unknown: [{ name: "delta", path: null, notes: 1 }] },
      }),
    ).toBe("0 added, 0 filtered. 1 note not imported: its project is not here (delta).");
  });

  test("reads well with many names: the first five, then how many more", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    const restored = names.map((name, index) => ({ id: String(index), name, added: 1 }));
    const note = memoryImportNote("fr", { added: 7, skipped: 0, projects: { restored, unknown: [] } });
    expect(note).toBe("7 ajoutés, 0 filtrés. 7 notes de projet remises sur a, b, c, d, e et 2 autres.");
    expect(
      memoryImportNote("en", {
        added: 0,
        skipped: 0,
        projects: { restored: [], unknown: restored.map((project) => ({ name: project.name, path: null, notes: 1 })) },
      }),
    ).toBe("0 added, 0 filtered. 7 notes not imported: their project is not here (a, b, c, d, e and 2 more).");
    const three = names.slice(0, 3).map((name, index) => ({ id: String(index), name, added: 1 }));
    expect(
      memoryImportNote("en", { added: 3, skipped: 0, projects: { restored: three, unknown: [] } }),
    ).toBe("3 added, 0 filtered. 3 project notes put back on a, b and c.");
  });
});
