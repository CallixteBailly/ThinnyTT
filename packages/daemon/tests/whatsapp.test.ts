import { describe, expect, test } from "bun:test";
import type { Fetcher } from "../src/telegram";
import {
  WHATSAPP_MESSAGE_MAX_CHARS,
  WhatsAppSender,
  isAccessToken,
  isGraphVersion,
  isPhoneNumberId,
  normalizePhone,
  splitMessage,
} from "../src/whatsapp";

// An invented token, written in two parts so that it reads as none: it opens nothing.
const TOKEN = ["EAATest", "InventedWhatsAppCloudTokenForTestsOnly0000"].join("");
const PHONE_NUMBER_ID = "1234567890";
const OWNER = "+33 6 12 34 56 78";
const OWNER_DIGITS = "33612345678";

/** One recorded call to the Graph API. */
interface GraphCall {
  url: string;
  method: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

/** Stands in for the Graph API: records each call and answers with `status` and `payload`. */
function graphApi(status = 200, payload: unknown = { messages: [{ id: "wamid.test" }] }) {
  const calls: GraphCall[] = [];
  const fetcher: Fetcher = async (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: input,
      method: init?.method ?? "GET",
      authorization: headers.Authorization ?? headers.authorization,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    });
    return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetcher };
}

/** A sender backed by a host that gives the invented credentials, with an optional pinned version. */
function senderWith(fetcher: Fetcher, graphVersion?: () => Promise<string | null>): WhatsAppSender {
  return new WhatsAppSender(
    {
      token: async () => TOKEN,
      phoneNumberId: async () => PHONE_NUMBER_ID,
      ...(graphVersion ? { graphVersion } : {}),
    },
    { fetch: fetcher },
  );
}

const bodyOf = (call: GraphCall): string => ((call.body.text as { body?: unknown }).body ?? "") as string;

describe("the shapes the WhatsApp Cloud API takes", () => {
  test("isPhoneNumberId keeps digits only, 5 to 30", () => {
    expect(isPhoneNumberId("12345")).toBe(true);
    expect(isPhoneNumberId("1234567890")).toBe(true);
    expect(isPhoneNumberId("1".repeat(30))).toBe(true);
    expect(isPhoneNumberId("1234")).toBe(false);
    expect(isPhoneNumberId("1".repeat(31))).toBe(false);
    expect(isPhoneNumberId("")).toBe(false);
    expect(isPhoneNumberId("1234 5678")).toBe(false);
    expect(isPhoneNumberId("12345abcde")).toBe(false);
    expect(isPhoneNumberId("+12345")).toBe(false);
  });

  test("normalizePhone keeps digits with a country code and drops the separators", () => {
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("33612345678");
    expect(normalizePhone("+33.6.12.34.56.78")).toBe("33612345678");
    expect(normalizePhone("+33-6-12-34-56-78")).toBe("33612345678");
    expect(normalizePhone("(+1) 212-555-0199")).toBe("12125550199");
    expect(normalizePhone("33612345678")).toBe("33612345678");
    expect(normalizePhone("  +33612345678 ")).toBe("33612345678");
    expect(normalizePhone("12125550199")).toBe("12125550199");
    // Too short without a country code, too long, or not a number at all: null.
    expect(normalizePhone("1234567")).toBeNull();
    expect(normalizePhone("1234567890123456")).toBeNull();
    expect(normalizePhone("call me")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("+++")).toBeNull();
  });

  test("isGraphVersion takes a version of Meta and nothing else", () => {
    expect(isGraphVersion("v27.0")).toBe(true);
    expect(isGraphVersion("27.0")).toBe(true);
    expect(isGraphVersion("v25.3")).toBe(true);
    expect(isGraphVersion("v27")).toBe(false);
    expect(isGraphVersion("27.0.1")).toBe(false);
    expect(isGraphVersion("latest")).toBe(false);
    expect(isGraphVersion("")).toBe(false);
  });

  test("isAccessToken keeps a shape of Meta token and nothing else", () => {
    expect(isAccessToken(TOKEN)).toBe(true);
    expect(isAccessToken("short")).toBe(false);
    expect(isAccessToken("")).toBe(false);
    expect(isAccessToken("has whitespace inside")).toBe(false);
  });

  test("splitMessage cuts a long text at a line or sentence boundary under the limit", () => {
    expect(splitMessage("Court recap.")).toEqual(["Court recap."]);
    expect(splitMessage("a".repeat(WHATSAPP_MESSAGE_MAX_CHARS))).toHaveLength(1);
    // 256 lines fill the limit exactly: the cut is the break line before the last one.
    const withLines = `${"premiere ligne.\n".repeat(256)}derniere ligne.`;
    const lineParts = splitMessage(withLines);
    expect(lineParts.length).toBeGreaterThan(1);
    for (const part of lineParts) expect(part.length).toBeLessThanOrEqual(WHATSAPP_MESSAGE_MAX_CHARS);
    expect(lineParts[0]!.endsWith(".")).toBe(true);
    expect(lineParts[1]!.startsWith("derniere")).toBe(true);
    // No line and no sentence in the back half: a hard cut, and the parts cover everything.
    const solid = "x".repeat(WHATSAPP_MESSAGE_MAX_CHARS + 500);
    const solidParts = splitMessage(solid);
    expect(solidParts).toHaveLength(2);
    expect(solidParts[0]!.length).toBe(WHATSAPP_MESSAGE_MAX_CHARS);
    expect(solidParts.join("")).toBe(solid);
  });
});

describe("the WhatsApp sender of the daemon", () => {
  test("sends the documented payload to the documented path with the bearer token", async () => {
    const graph = graphApi();
    const sender = senderWith(graph.fetcher);
    expect(await sender.send(OWNER, "Recap du jour.")).toBe(true);
    expect(graph.calls).toHaveLength(1);
    const call = graph.calls[0]!;
    expect(call.url).toBe(`https://graph.facebook.com/v27.0/${PHONE_NUMBER_ID}/messages`);
    expect(call.method).toBe("POST");
    expect(call.authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: OWNER_DIGITS,
      type: "text",
      text: { body: "Recap du jour." },
    });
    const status = await sender.status();
    expect(status.configured).toBe(true);
    expect(status.connected).toBe(true);
    expect(status.lastError).toBeNull();
    expect(status.lastAttemptAt).not.toBeNull();
  });

  test("splits a recap above the limit into messages that each stay under it", async () => {
    const graph = graphApi();
    const sender = senderWith(graph.fetcher);
    const sentence = "Le rapport du matin est pret et la boite est lue. ";
    const text = sentence.repeat(300);
    expect(text.length).toBeGreaterThan(WHATSAPP_MESSAGE_MAX_CHARS);
    expect(await sender.send(OWNER, text)).toBe(true);
    expect(graph.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of graph.calls) {
      expect(call.body.to).toBe(OWNER_DIGITS);
      expect(bodyOf(call).length).toBeLessThanOrEqual(WHATSAPP_MESSAGE_MAX_CHARS);
    }
    const joined = graph.calls.map(bodyOf).join(" ").replace(/\s+/g, " ").trim();
    expect(joined).toBe(text.replace(/\s+/g, " ").trim());
  });

  test("a refusal of Meta makes send false with a one-line error that names no token", async () => {
    const graph = graphApi(400, { error: { message: "Invalid parameter", type: "OAuthException", code: 100 } });
    const sender = senderWith(graph.fetcher);
    expect(await sender.send(OWNER, "Recap.")).toBe(false);
    expect(graph.calls).toHaveLength(1);
    const status = await sender.status();
    expect(status.connected).toBe(false);
    expect(status.lastError).not.toBeNull();
    expect(status.lastError!.includes("\n")).toBe(false);
    expect(status.lastError!.includes(TOKEN)).toBe(false);
    expect(status.lastError).toContain("400");
  });

  test("a refused token is said so without quoting it", async () => {
    const graph = graphApi(401, { error: { message: `Invalid OAuth token ${TOKEN}` } });
    const sender = senderWith(graph.fetcher);
    expect(await sender.send(OWNER, "Recap.")).toBe(false);
    const status = await sender.status();
    expect(status.lastError).toContain("401");
    expect(status.lastError).toContain("token");
    expect(status.lastError!.includes(TOKEN)).toBe(false);
  });

  test("a send without a configured connector asks for nothing", async () => {
    const graph = graphApi();
    const sender = new WhatsAppSender({ token: async () => null, phoneNumberId: async () => null }, { fetch: graph.fetcher });
    expect(await sender.send(OWNER, "Recap.")).toBe(false);
    expect(graph.calls).toHaveLength(0);
    const status = await sender.status();
    expect(status.configured).toBe(false);
    expect(status.connected).toBe(false);
    expect(status.lastError).toContain("not configured");
  });

  test("a send to a badly written number, or an empty text, asks for nothing", async () => {
    const graph = graphApi();
    const sender = senderWith(graph.fetcher);
    expect(await sender.send("not a number", "Recap.")).toBe(false);
    expect(await sender.send(OWNER, "   ")).toBe(false);
    expect(graph.calls).toHaveLength(0);
  });

  test("a host that fails to give its credentials reads as unconfigured, and status never throws", async () => {
    const sender = new WhatsAppSender({
      token: async () => {
        throw new Error("keychain is locked");
      },
      phoneNumberId: async () => PHONE_NUMBER_ID,
    });
    const status = await sender.status();
    expect(status.configured).toBe(false);
    expect(status.connected).toBe(false);
    expect(await sender.send(OWNER, "Recap.")).toBe(false);
  });

  test("the host pins an older Graph version when one is written as a version", async () => {
    const graph = graphApi();
    const sender = senderWith(graph.fetcher, async () => "25.0");
    expect(await sender.send(OWNER, "Recap.")).toBe(true);
    expect(graph.calls[0]!.url).toBe(`https://graph.facebook.com/v25.0/${PHONE_NUMBER_ID}/messages`);
  });

  test("a nonsense version override keeps the version of the module", async () => {
    const graph = graphApi();
    const sender = senderWith(graph.fetcher, async () => "latest");
    expect(await sender.send(OWNER, "Recap.")).toBe(true);
    expect(graph.calls[0]!.url).toBe(`https://graph.facebook.com/v27.0/${PHONE_NUMBER_ID}/messages`);
  });

  test("a network that answers nothing at all is said so", async () => {
    const graph = graphApi(200, null);
    const sender = senderWith(graph.fetcher);
    expect(await sender.send(OWNER, "Recap.")).toBe(false);
    expect((await sender.status()).lastError).toContain("message id");
  });
});
