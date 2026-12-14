import { describe, expect, test } from "bun:test";
import { ConnectorError } from "../src/connector-error";
import {
  COMPOSIO_TOOLKITS,
  ComposioConnector,
  type ComposioHost,
  mapConnectionStatus,
  parseConnectedAccounts,
} from "../src/composio-connector";
import type { Fetcher } from "../src/telegram";

// An invented key, written in two parts so that it reads as none: it opens nothing.
const KEY = ["composio-test", "not-a-real-key"].join("-");
// Identifiers of the shape Composio answers, invented for the tests alone.
const ACCOUNT_ID = "ca-test-0001";
const AUTH_CONFIG_ID = "ac-test-0001";
const REDIRECT = "https://backend.composio.dev/redirect/test-0001";
const ORIGIN = "https://backend.composio.dev/api/v3.1";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Route = (input: string, init?: RequestInit) => Response | undefined;

/** Stands in for the Composio API: records each call and answers from the routes given. */
function fakeApi(routes: Route) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher: Fetcher = async (input, init) => {
    calls.push({ url: input, init });
    return routes(input, init) ?? json({ error: { message: "unrouted" } }, 404);
  };
  return { calls, fetcher };
}

const host = (key: string | null = KEY): ComposioHost => ({ apiKey: async () => key });

/** An account as the API holds it in a page of connected accounts. */
const accountRow = (id: string, status: string, toolkit: string) => ({
  id,
  status,
  toolkit: { slug: toolkit },
  created_at: "2026-12-14T08:00:00Z",
});

describe("the Composio connector", () => {
  test("keeps the three toolkits the assistant may reach", () => {
    expect(COMPOSIO_TOOLKITS).toEqual(["gmail", "googlecalendar", "googledrive"]);
  });

  test("maps the statuses Composio writes onto the few it reports", () => {
    expect(mapConnectionStatus("ACTIVE")).toBe("ACTIVE");
    expect(mapConnectionStatus("INITIALIZING")).toBe("PENDING");
    expect(mapConnectionStatus("INITIATED")).toBe("PENDING");
    expect(mapConnectionStatus("FAILED")).toBe("FAILED");
    expect(mapConnectionStatus("EXPIRED")).toBe("EXPIRED");
    expect(mapConnectionStatus("SOMETHING_ELSE")).toBe("UNKNOWN");
    expect(mapConnectionStatus(undefined)).toBe("UNKNOWN");
  });

  test("reads the accounts of a page and leaves the malformed rows out", () => {
    const accounts = parseConnectedAccounts({
      items: [
        accountRow(ACCOUNT_ID, "ACTIVE", "gmail"),
        { id: 42, status: "ACTIVE" },
        "nope",
        { id: "x", status: "ACTIVE", toolkit: { slug: "gmail" } },
      ],
      next_cursor: null,
    });
    expect(accounts).toEqual([{ id: ACCOUNT_ID, toolkit: "gmail", status: "ACTIVE", createdAt: "2026-12-14T08:00:00Z" }]);
    expect(parseConnectedAccounts(null)).toEqual([]);
    expect(parseConnectedAccounts({})).toEqual([]);
    expect(parseConnectedAccounts({ items: "three" })).toEqual([]);
  });

  test("refuses everything before any request when no key is present", async () => {
    const api = fakeApi(() => undefined);
    const connector = new ComposioConnector(host(null), { fetch: api.fetcher });
    expect(await connector.status()).toEqual({ configured: false, connected: false, accounts: [], lastError: null });
    await expect(connector.initiateConnection({ toolkit: "gmail" })).rejects.toBeInstanceOf(ConnectorError);
    await expect(connector.connectionStatus(ACCOUNT_ID)).rejects.toBeInstanceOf(ConnectorError);
    await expect(connector.disconnect(ACCOUNT_ID)).rejects.toBeInstanceOf(ConnectorError);
    await expect(connector.listTools({ toolkit: "gmail" })).rejects.toBeInstanceOf(ConnectorError);
    await expect(
      connector.executeTool({ toolkit: "gmail", tool: "GMAIL_GET_PROFILE", connectedAccountId: ACCOUNT_ID, args: {} }),
    ).rejects.toBeInstanceOf(ConnectorError);
    expect(api.calls).toHaveLength(0);
  });

  test("refuses an unknown toolkit before any request", async () => {
    const api = fakeApi(() => json({ items: [] }));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    await expect(connector.initiateConnection({ toolkit: "slack" })).rejects.toBeInstanceOf(ConnectorError);
    await expect(connector.listTools({ toolkit: "GDrive" })).rejects.toBeInstanceOf(ConnectorError);
    await expect(
      connector.executeTool({ toolkit: "notion", tool: "GMAIL_GET_PROFILE", connectedAccountId: ACCOUNT_ID, args: {} }),
    ).rejects.toBeInstanceOf(ConnectorError);
    expect(api.calls).toHaveLength(0);
  });

  test("reports zero, one and several accounts, and keeps the list for a minute", async () => {
    let time = 0;
    let items: unknown[] = [];
    const api = fakeApi((input) => {
      if (input === `${ORIGIN}/connected_accounts`) return json({ items, next_cursor: null });
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher, now: () => time });

    items = [];
    const empty = await connector.status();
    expect(empty).toEqual({ configured: true, connected: true, accounts: [], lastError: null });
    expect(api.calls).toHaveLength(1);

    // Still inside the minute: the empty list comes back from the cache, nothing is asked again.
    const cached = await connector.status();
    expect(cached.accounts).toEqual([]);
    expect(api.calls).toHaveLength(1);

    time += 60_001;
    items = [accountRow(ACCOUNT_ID, "ACTIVE", "gmail")];
    const one = await connector.status();
    expect(one.accounts).toEqual([{ id: ACCOUNT_ID, toolkit: "gmail", status: "ACTIVE", createdAt: "2026-12-14T08:00:00Z" }]);
    expect(api.calls).toHaveLength(2);

    time += 60_001;
    items = [accountRow(ACCOUNT_ID, "ACTIVE", "gmail"), accountRow("ca-test-0002", "INITIALIZING", "googlecalendar")];
    const two = await connector.status();
    expect(two.accounts.map((entry) => [entry.toolkit, entry.status])).toEqual([
      ["gmail", "ACTIVE"],
      ["googlecalendar", "PENDING"],
    ]);
    expect(api.calls).toHaveLength(3);
  });

  test("turns a refusal of the key into a reported error, without throwing", async () => {
    const api = fakeApi(() => json({ error: { message: "invalid api key" } }, 401));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const status = await connector.status();
    expect(status.configured).toBe(true);
    expect(status.connected).toBe(false);
    expect(status.accounts).toEqual([]);
    expect(status.lastError).toBe("Composio refused the API key");
  });

  test("reports a service it cannot reach, without throwing", async () => {
    const api = fakeApi(() => {
      throw new Error("offline");
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const status = await connector.status();
    expect(status.connected).toBe(false);
    expect(status.lastError).toBe("Composio could not be reached");
  });

  test("starts a sign-in and hands back the account id and an https link", async () => {
    const api = fakeApi((input) => {
      if (input === `${ORIGIN}/auth_configs?toolkit_slug=gmail`) {
        return json({
          items: [
            { id: AUTH_CONFIG_ID, is_disabled: false, is_composio_managed: true },
            { id: "ac-custom-9999", is_disabled: false, is_composio_managed: false },
          ],
        });
      }
      if (input === `${ORIGIN}/connected_accounts/link`) {
        return json(
          {
            link_token: "tok-1",
            redirect_url: REDIRECT,
            connected_account_id: ACCOUNT_ID,
            expires_at: "2026-12-14T09:00:00Z",
          },
          201,
        );
      }
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const reply = await connector.initiateConnection({ toolkit: "gmail" });
    expect(reply).toEqual({ connectedAccountId: ACCOUNT_ID, redirectUrl: REDIRECT });

    const link = api.calls.find((call) => call.url === `${ORIGIN}/connected_accounts/link`);
    expect(link).toBeDefined();
    expect(JSON.parse(String(link!.init!.body))).toEqual({ auth_config_id: AUTH_CONFIG_ID, user_id: "default" });
    // The managed auth configuration is preferred over a custom one.
    expect(JSON.parse(String(link!.init!.body)).auth_config_id).toBe(AUTH_CONFIG_ID);
    expect((link!.init!.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
    expect(link!.init!.method).toBe("POST");
  });

  test("refuses a sign-in link that is not https", async () => {
    const api = fakeApi((input) => {
      if (input === `${ORIGIN}/auth_configs?toolkit_slug=gmail`) {
        return json({ items: [{ id: AUTH_CONFIG_ID, is_disabled: false, is_composio_managed: true }] });
      }
      if (input === `${ORIGIN}/connected_accounts/link`) {
        return json({ redirect_url: "http://backend.composio.dev/redirect/test-0001", connected_account_id: ACCOUNT_ID });
      }
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    await expect(connector.initiateConnection({ toolkit: "gmail" })).rejects.toBeInstanceOf(ConnectorError);
  });

  test("refuses to start a sign-in when Composio holds no configuration for the toolkit", async () => {
    const api = fakeApi((input) => {
      if (input === `${ORIGIN}/auth_configs?toolkit_slug=googledrive`) return json({ items: [] });
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    await expect(connector.initiateConnection({ toolkit: "googledrive" })).rejects.toBeInstanceOf(ConnectorError);
  });

  test("reads the status of a connection and the link to offer while it is pending", async () => {
    let body: unknown = { id: ACCOUNT_ID, status: "ACTIVE", state: { val: {} } };
    const api = fakeApi((input) => {
      if (input === `${ORIGIN}/connected_accounts/${ACCOUNT_ID}`) return json(body);
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    expect(await connector.connectionStatus(ACCOUNT_ID)).toEqual({ status: "ACTIVE", redirectUrl: null });

    body = { id: ACCOUNT_ID, status: "INITIALIZING", state: { val: { redirectUrl: REDIRECT } } };
    expect(await connector.connectionStatus(ACCOUNT_ID)).toEqual({ status: "PENDING", redirectUrl: REDIRECT });
    expect(api.calls).toHaveLength(2);
    expect((api.calls[0]!.init!.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
  });

  test("refuses an identifier that is not written as Composio writes them", async () => {
    const api = fakeApi(() => json({}));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    await expect(connector.connectionStatus("../secrets")).rejects.toBeInstanceOf(ConnectorError);
    await expect(connector.disconnect("not a token")).rejects.toBeInstanceOf(ConnectorError);
    await expect(
      connector.executeTool({ toolkit: "gmail", tool: "GMAIL_GET_PROFILE", connectedAccountId: "ca_", args: {} }),
    ).rejects.toBeInstanceOf(ConnectorError);
    expect(api.calls).toHaveLength(0);
  });

  test("forgets a connection with a delete", async () => {
    const api = fakeApi((input, init) => {
      if (input === `${ORIGIN}/connected_accounts/${ACCOUNT_ID}` && init?.method === "DELETE") return json({});
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    await expect(connector.disconnect(ACCOUNT_ID)).resolves.toBeUndefined();
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]!.init!.method).toBe("DELETE");
  });

  test("lists the tools of a toolkit, malformed rows aside", async () => {
    const api = fakeApi((input) => {
      if (input === `${ORIGIN}/tools?toolkit_slug=gmail`) {
        return json({
          items: [
            { slug: "GMAIL_GET_PROFILE", name: "Get profile", description: "Reads the profile of the account." },
            { slug: "lowercase_slug", name: "Not a slug", description: "" },
            { name: "No slug at all" },
            { slug: "GMAIL_SEND_EMAIL", name: "Send email", description: "Sends one." },
          ],
        });
      }
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    expect(await connector.listTools({ toolkit: "gmail" })).toEqual([
      { slug: "GMAIL_GET_PROFILE", name: "Get profile", description: "Reads the profile of the account." },
      { slug: "GMAIL_SEND_EMAIL", name: "Send email", description: "Sends one." },
    ]);
  });

  test("refuses a tool not named as Composio names its slugs, before any request", async () => {
    const api = fakeApi(() => json({}));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    await expect(
      connector.executeTool({ toolkit: "gmail", tool: "gmail_get_profile", connectedAccountId: ACCOUNT_ID, args: {} }),
    ).rejects.toBeInstanceOf(ConnectorError);
    await expect(
      connector.executeTool({ toolkit: "gmail", tool: "GMAILGETPROFILE", connectedAccountId: ACCOUNT_ID, args: {} }),
    ).rejects.toBeInstanceOf(ConnectorError);
    expect(api.calls).toHaveLength(0);
  });

  test("runs a tool with the arguments and the connected account, and answers with the data", async () => {
    let sent: unknown = null;
    const api = fakeApi((input, init) => {
      if (input === `${ORIGIN}/tools/execute/GMAIL_GET_PROFILE` && init?.method === "POST") {
        sent = JSON.parse(String(init!.body));
        return json({ successful: true, data: { emailAddress: "me@example.com" } });
      }
      return undefined;
    });
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const answer = await connector.executeTool({
      toolkit: "gmail",
      tool: "GMAIL_GET_PROFILE",
      connectedAccountId: ACCOUNT_ID,
      args: { user_id: "me" },
    });
    expect(answer).toEqual({ successful: true, data: { emailAddress: "me@example.com" } });
    expect(sent).toEqual({ connected_account_id: ACCOUNT_ID, arguments: { user_id: "me" } });
    expect((api.calls[0]!.init!.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
  });

  test("reports a tool Composio could not complete, with the reason the service gives", async () => {
    const api = fakeApi(() => json({ successful: false, error: "missing_scope", data: {} }));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const error = await connector
      .executeTool({ toolkit: "gmail", tool: "GMAIL_SEND_EMAIL", connectedAccountId: ACCOUNT_ID, args: {} })
      .then(() => null)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectorError);
    expect(String((error as ConnectorError).message)).toContain("missing_scope");
  });

  test("turns an answer that is not JSON into a ConnectorError", async () => {
    const api = fakeApi(() => new Response("<html>gateway error</html>", { status: 200 }));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const error = await connector
      .listTools({ toolkit: "gmail" })
      .then(() => null)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).status).toBeNull();
  });

  test("turns a refusal of the key into a ConnectorError that carries the status", async () => {
    const api = fakeApi(() => json({ error: { message: "invalid api key" } }, 401));
    const connector = new ComposioConnector(host(), { fetch: api.fetcher });
    const error = await connector
      .executeTool({ toolkit: "gmail", tool: "GMAIL_GET_PROFILE", connectedAccountId: ACCOUNT_ID, args: {} })
      .then(() => null)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).status).toBe(401);
    // The key is never quoted back.
    expect(String((error as ConnectorError).message)).not.toContain(KEY);
  });
});
