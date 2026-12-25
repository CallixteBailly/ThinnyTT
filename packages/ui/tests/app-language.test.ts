import { describe, expect, test } from "bun:test";

// The language provider is rendered by the app component itself (App.tsx): a context read
// (`useT`, `useLang`, `useContext(LangContext)`) in that component gets the default language,
// "fr", whatever the interface shows. F33 of the polish pass: the title of the assistant and
// schedules views, the connection banner and its two buttons stayed in French with the
// interface in English.
describe("The strings of the app component", () => {
  test("take the resolved language, never the context above the provider", async () => {
    const source = await Bun.file(new URL("../src/App.tsx", import.meta.url)).text();
    expect(source).not.toMatch(/\buseT\(/);
    expect(source).not.toMatch(/\buseLang\(/);
    expect(source).not.toMatch(/useContext\(LangContext\)/);
    expect(source).toContain("const uiLang = resolveUiLang(settings.language);");
    expect(source).toContain("tr(uiLang, key, vars)");
    expect(source).toContain("<LangProvider lang={uiLang}>");
  });
});
