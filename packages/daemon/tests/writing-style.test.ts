import { describe, expect, test } from "bun:test";
import { OutlookConnector, ownText, parseSentMessages, type OutlookHost } from "../src/outlook-connector";
import { WRITING_STYLE_SAMPLE_MAX, parseWritingStyle, styleSamples, writingStyleRequest } from "../src/writing-style";
import type { Fetcher } from "../src/telegram";

// Invented values, written in two parts so that they read as none: they open nothing.
const CLIENT_ID = "11111111-2222-4333-8444-555555555555";
const ACCESS = ["fake-outlook-access", "token-for-tests-only"].join("-");
const REFRESH = ["fake-outlook-refresh", "token-for-tests-only"].join("-");

const SENT_MAIL =
  "Salut Claire,\n\nJe repasse vers toi pour la feuille de route : on garde jeudi ?\n\nJe peux faire 10 h ou 15 h, dis-moi ce qui t'arrange.\n\nA bientot,\nAlex\n-- \nAlex Martin\nResponsable produit\n+33 6 12 34 56 78\n";

describe("what the owner wrote in an email", () => {
  test("keeps the text of the owner, and stops where a signature or a quoted reply starts", () => {
    expect(ownText(SENT_MAIL)).toBe(
      "Salut Claire,\n\nJe repasse vers toi pour la feuille de route : on garde jeudi ?\n\nJe peux faire 10 h ou 15 h, dis-moi ce qui t'arrange.\n\nA bientot,\nAlex",
    );
    const reply = "D'accord pour jeudi 10 h.\n\nDe : Claire <claire@example.com>\nEnvoyé : lundi\n\nOn garde jeudi ?\n> un quote";
    expect(ownText(reply)).toBe("D'accord pour jeudi 10 h.");
    expect(ownText("Vu.\n> message d'origine\n> suite")).toBe("Vu.");
    expect(ownText("Vu.\n----- Message d'origine -----\nDe : x\n")).toBe("Vu.");
    expect(ownText("Sent from my iPhone")).toBe("");
  });

  test("reads the sent folder as samples: HTML made text, short answers and rows without id left out", () => {
    const parsed = parseSentMessages([
      {
        id: "s1",
        subject: "Feuille de route",
        sentDateTime: "2026-12-12T09:00:00Z",
        body: { contentType: "text", content: SENT_MAIL },
      },
      {
        id: "s2",
        subject: "HTML",
        sentDateTime: "2026-12-12T10:00:00Z",
        body: {
          contentType: "html",
          content: "<style>p{}</style><p>Bonjour&nbsp;tous,&amp;</p><p>Voici le plan&nbsp;:<br>1. A<br>2. B &lt;ui&gt;</p>",
        },
      },
      { id: "s3", subject: "trop court", sentDateTime: "2026-12-12T11:00:00Z", body: { contentType: "text", content: "Ok" } },
      { subject: "sans id", body: { contentType: "text", content: SENT_MAIL } },
      null,
    ]);
    expect(parsed.map((item) => item.id)).toEqual(["s1", "s2"]);
    expect(parsed[0]!.body).not.toContain("Alex Martin");
    expect(parsed[1]!.body).toBe("Bonjour tous,&\nVoici le plan :\n1. A\n2. B <ui>");
  });

  test("asks Microsoft Graph for the sent folder with the right of the inbox, and wants plain text", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetcher: Fetcher = async (input, init) => {
      const url = String(input);
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      const ok = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/oauth2/v2.0/token")) return ok({ access_token: ACCESS, refresh_token: "next", expires_in: 3600 });
      return ok({
        value: [
          { id: "s1", subject: "Feuille de route", sentDateTime: "2026-12-12T09:00:00Z", body: { contentType: "text", content: SENT_MAIL } },
        ],
      });
    };
    let saved: string | null = REFRESH;
    const host: OutlookHost = {
      clientId: async () => CLIENT_ID,
      clientIdFromEnv: () => false,
      refreshToken: async () => saved,
      refreshTokenSaved: async () => saved !== null,
      saveRefreshToken: async (value) => {
        saved = value;
      },
      clearRefreshToken: async () => {
        saved = null;
      },
    };
    const outlook = new OutlookConnector(host, { fetch: fetcher });
    const sent = await outlook.readSentItems({ limit: 500 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.sentAt).toBe("2026-12-12T09:00:00Z");
    const graph = calls.find((call) => call.url.includes("graph.microsoft.com"))!;
    expect(graph.url).toContain("https://graph.microsoft.com/v1.0/me/mailFolders/sentitems/messages?$top=50");
    expect(graph.url).toContain("$orderby=sentDateTime%20desc");
    expect(graph.headers.Authorization).toBe("Bearer " + ACCESS);
    expect(graph.headers.Prefer).toBe('outlook.body-content-type="text"');
    // One call for the token, one for the folder: nothing else reaches Microsoft.
    expect(calls).toHaveLength(2);
  });
});

describe("the writing style read from the sent mail", () => {
  const sent = Array.from({ length: WRITING_STYLE_SAMPLE_MAX + 5 }, (_, index) => ({
    id: `s${index}`,
    subject: "S".repeat(300) + index,
    sentAt: "2026-12-12T09:00:00Z",
    body: "b".repeat(2000) + index,
  }));

  test("sends few and cut samples, without the ids of the mailbox", () => {
    const samples = styleSamples(sent);
    expect(samples).toHaveLength(WRITING_STYLE_SAMPLE_MAX);
    expect(samples[0]!.body).toHaveLength(1200);
    expect(samples[0]!.subject).toHaveLength(200);
    const request = writingStyleRequest(samples);
    expect(request).not.toContain("\"s0\"");
    expect(JSON.parse(request)[0]).toEqual({ sample: 1, subject: samples[0]!.subject, body: samples[0]!.body });
  });

  test("keeps a portrait of a voice, and never an address, a link or a long number", () => {
    const answer = [
      "## Style",
      "- Warm and direct; short paragraphs, no bullets.",
      "* Tutoiement with colleagues, vouvoiement with clients.",
      '1. Opens with "Salut", closes with "A bientot".',
      "2. Writes to alice@example.com and signs with a link https://example.com/x and +33 6 12 34 56 78.",
      "",
    ].join("\n");
    const style = parseWritingStyle(answer);
    expect(style).toContain("Warm and direct");
    expect(style).toContain("Tutoiement with colleagues");
    expect(style).toContain('Opens with "Salut"');
    expect(style).not.toContain("alice@example.com");
    expect(style).not.toContain("https://example.com");
    expect(style).not.toContain("33612345678");
    expect(style).not.toMatch(/^\s*[-*#]/m);
    expect(style.length).toBeLessThanOrEqual(600);
    expect(parseWritingStyle("")).toBe("");
  });
});
