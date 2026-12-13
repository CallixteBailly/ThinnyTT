import { describe, expect, test } from "bun:test";
import {
  OUTLOOK_CLIENT_ID_VAR,
  OutlookConnector,
  isClientId,
  parseInboxMessages,
  type OutlookHost,
} from "../src/outlook-connector";
import type { Fetcher } from "../src/telegram";

// Invented UUIDs and fake tokens built from parts so nothing looks like a live credential.
const CLIENT_ID = "11111111-2222-4333-8444-555555555555";
const ACCESS_ONE = ["fake-outlook-access", "token-one-for-tests"].join("-");
const ACCESS_TWO = ["fake-outlook-access", "token-two-for-tests"].join("-");
const REFRESH_ONE = ["fake-outlook-refresh", "token-one-for-tests"].join("-");
const REFRESH_TWO = ["fake-outlook-refresh", "token-two-for-tests"].join("-");

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function makeHost(initial: { clientId?: string | null; fromEnv?: boolean; refresh?: string | null } = {}) {
  let savedRefresh: string | null = initial.refresh ?? null;
  const host: OutlookHost = {
    clientId: async () => ("clientId" in initial ? initial.clientId ?? null : CLIENT_ID),
    clientIdFromEnv: () => initial.fromEnv === true,
    refreshToken: async () => savedRefresh,
    refreshTokenSaved: async () => savedRefresh !== null,
    saveRefreshToken: async (value: string) => {
      savedRefresh = value;
    },
    clearRefreshToken: async () => {
      savedRefresh = null;
    },
  };
  return { host, currentRefresh: () => savedRefresh };
}

describe("Outlook client identifier", () => {
  test("accepts an Entra application UUID and refuses anything else", () => {
    expect(OUTLOOK_CLIENT_ID_VAR).toBe("THINNY_OUTLOOK_CLIENT_ID");
    expect(isClientId(CLIENT_ID)).toBe(true);
    expect(isClientId(CLIENT_ID.toUpperCase())).toBe(true);
    for (const bad of ["", "not-a-uuid", "11111111-2222-4333-8444-55555555555", `${CLIENT_ID}/extra`, "fake-key"]) {
      expect(isClientId(bad)).toBe(false);
    }
  });
});

describe("Outlook inbox message parsing", () => {
  test("extracts sender, subject, date, preview and unread flag and skips broken entries", () => {
    const parsed = parseInboxMessages([
      {
        id: "m1",
        subject: "  Facture mars  ",
        from: { emailAddress: { name: "Alice", address: "alice@example.com" } },
        receivedDateTime: "2026-12-13T08:15:00Z",
        bodyPreview: "Bonjour,\n\nVoici la facture.",
        isRead: false,
      },
      {
        id: "m2",
        subject: "",
        from: { emailAddress: { name: "bob@example.com", address: "bob@example.com" } },
        receivedDateTime: "2026-12-13T07:00:00Z",
        bodyPreview: "x".repeat(400),
        isRead: true,
      },
      null,
      { subject: "no id" },
    ]);
    expect(parsed).toEqual([
      {
        id: "m1",
        subject: "Facture mars",
        from: "Alice <alice@example.com>",
        receivedAt: "2026-12-13T08:15:00Z",
        preview: "Bonjour, Voici la facture.",
        unread: true,
      },
      {
        id: "m2",
        subject: "",
        from: "bob@example.com",
        receivedAt: "2026-12-13T07:00:00Z",
        preview: "x".repeat(280),
        unread: false,
      },
    ]);
    expect(parseInboxMessages("bad")).toEqual([]);
  });
});

describe("OutlookConnector", () => {
  test("signs in with device code, waits while pending, stores refresh token, and reads the inbox", async () => {
    const calls: Array<{ url: string; method: string; auth: string | null; body: string }> = [];
    let tokenPolls = 0;
    const fetcher: Fetcher = async (url, init) => {
      const headers = new Headers(init?.headers);
      const body = init?.body ? String(init.body) : "";
      calls.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization"), body });

      if (url.endsWith("/devicecode")) {
        return jsonRes({
          device_code: "dev-code-1",
          user_code: "ABCD-EFGH",
          verification_uri: "https://microsoft.com/devicelogin",
          expires_in: 600,
          interval: 1,
          message: "Go to https://microsoft.com/devicelogin and enter ABCD-EFGH",
        });
      }
      if (url.endsWith("/token")) {
        tokenPolls += 1;
        if (tokenPolls === 1) {
          return jsonRes({ error: "authorization_pending" }, 400);
        }
        return jsonRes({
          access_token: ACCESS_ONE,
          refresh_token: REFRESH_ONE,
          expires_in: 3600,
        });
      }
      if (url.startsWith("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages")) {
        return jsonRes({
          value: [
            {
              id: "msg-1",
              subject: "Réunion 10h",
              from: { emailAddress: { name: "Claire", address: "claire@example.com" } },
              receivedDateTime: "2026-12-13T09:00:00Z",
              bodyPreview: "On se retrouve en salle B.",
              isRead: false,
            },
          ],
        });
      }
      return jsonRes({ error: "unexpected" }, 404);
    };

    const { host, currentRefresh } = makeHost();
    const connector = new OutlookConnector(host, { fetch: fetcher, pollDelayMs: 5 });

    const before = await connector.status();
    expect(before).toEqual({
      clientIdSaved: true,
      clientIdFromEnv: false,
      connected: false,
      signingIn: false,
      devicePrompt: null,
      lastError: null,
    });

    const prompt = await connector.startSignIn();
    expect(prompt.userCode).toBe("ABCD-EFGH");
    expect(prompt.verificationUri).toBe("https://microsoft.com/devicelogin");

    // Wait for the background poll to finish the device code exchange.
    await Bun.sleep(40);
    expect(currentRefresh()).toBeTruthy();
    expect(await connector.status()).toMatchObject({ connected: true, signingIn: false, devicePrompt: null, lastError: null });

    const messages = await connector.readInbox({ limit: 5, unreadOnly: true });
    expect(messages).toHaveLength(1);
    expect(messages[0]!.subject).toBe("Réunion 10h");

    const graphCall = calls.find((c) => c.url.includes("graph.microsoft.com"))!;
    expect(graphCall.auth).toBe(`Bearer ${ACCESS_ONE}`);
    expect(graphCall.url).toContain("$top=5");
    expect(graphCall.url).toContain("isRead%20eq%20false");
    await connector.stop();
  });

  test("refreshes the access token from a saved refresh token and rotates it when Microsoft sends a new one", async () => {
    const auths: string[] = [];
    const fetcher: Fetcher = async (url, init) => {
      if (url.endsWith("/token")) {
        expect(String(init?.body)).toContain("grant_type=refresh_token");
        return jsonRes({
          access_token: ACCESS_TWO,
          refresh_token: REFRESH_TWO,
          expires_in: 3600,
        });
      }
      auths.push(new Headers(init?.headers).get("authorization") ?? "");
      return jsonRes({ value: [] });
    };

    // Stored in the Keychain in the encoded form produced by the connector.
    const encoded = `b64:${Buffer.from(REFRESH_ONE, "utf8").toString("base64url")}`;
    const { host, currentRefresh } = makeHost({ refresh: encoded });
    const connector = new OutlookConnector(host, { fetch: fetcher });

    const messages = await connector.readInbox({ limit: 3 });
    expect(messages).toEqual([]);
    expect(auths).toEqual([`Bearer ${ACCESS_TWO}`]);
    // Refresh token was rotated and encoded cleanly.
    expect(currentRefresh()).toBe(`b64:${Buffer.from(REFRESH_TWO, "utf8").toString("base64url")}`);
  });

  test("clears a revoked refresh token and reports sign-in expired without leaking the token", async () => {
    const fetcher: Fetcher = async (url) => {
      if (url.endsWith("/token")) {
        return jsonRes({ error: "invalid_grant", error_description: "expired" }, 400);
      }
      return jsonRes({}, 500);
    };

    const { host, currentRefresh } = makeHost({ refresh: REFRESH_ONE });
    const connector = new OutlookConnector(host, { fetch: fetcher });
    await expect(connector.readInbox()).rejects.toThrow("Outlook sign-in expired");
    expect(currentRefresh()).toBeNull();
    expect((await connector.status()).connected).toBe(false);
  });

  test("refuses to start sign-in without a valid client ID and disconnects cleanly", async () => {
    const { host } = makeHost({ clientId: null });
    const connector = new OutlookConnector(host);
    await expect(connector.startSignIn()).rejects.toThrow("Outlook client ID is not configured");
    await expect(connector.readInbox()).rejects.toThrow("Outlook is not connected");
  });

  test("cancels an in-flight device sign-in on disconnect or stop", async () => {
    let tokenCalls = 0;
    const fetcher: Fetcher = async (url) => {
      if (url.endsWith("/devicecode")) {
        return jsonRes({
          device_code: "dev-2",
          user_code: "WXYZ-1234",
          verification_uri: "https://microsoft.com/devicelogin",
          expires_in: 600,
          interval: 1,
          message: "Enter WXYZ-1234",
        });
      }
      tokenCalls += 1;
      return jsonRes({ error: "authorization_pending" }, 400);
    };
    const { host } = makeHost();
    const connector = new OutlookConnector(host, { fetch: fetcher, pollDelayMs: 10 });
    await connector.startSignIn();
    expect((await connector.status()).signingIn).toBe(true);
    await connector.disconnect();
    expect((await connector.status()).signingIn).toBe(false);
    const afterDisconnect = tokenCalls;
    await Bun.sleep(35);
    expect(tokenCalls).toBe(afterDisconnect);
  });
});
