import { beforeEach, describe, expect, test } from "bun:test";
import { ConnectorError } from "../src/connector-error";
import {
  N8N_API_KEY_VAR,
  N8N_BASE_URL_VAR,
  N8nConnector,
  assertPublicN8nHost,
  clearN8nHostCache,
  isN8nId,
  validateN8nBaseUrl,
  validateWebhookPath,
} from "../src/n8n-connector";
import type { N8nHost } from "../src/n8n-connector";
import type { Fetcher } from "../src/telegram";

// An invented key, written in two parts so that it reads as none: it opens nothing.
const API_KEY = ["fake-n8n-api", "key-for-tests-only-0000000000"].join("-");

const CLOUD_ORIGIN = "https://check.app.n8n.cloud";
const PUBLIC_V4 = [{ address: "93.184.216.34", family: 4 }];

const host = (baseUrl: string | null = CLOUD_ORIGIN, apiKey: string | null = API_KEY): N8nHost => ({
  apiKey: async () => apiKey,
  baseUrl: async () => baseUrl,
});

const publicDns = async () => PUBLIC_V4;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Writes down each order and answers as `answer` says. */
function recordingFetcher(answer: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher: Fetcher = async (input, init) => {
    calls.push({ url: input, init: init ?? {} });
    return answer(input, init ?? {});
  };
  const header = (call: { init: RequestInit } | undefined, name: string): string => {
    const headers = call?.init.headers as Record<string, string> | undefined;
    return headers?.[name] ?? "";
  };
  return { calls, fetcher, header };
}

beforeEach(() => {
  clearN8nHostCache();
  delete process.env[N8N_BASE_URL_VAR];
  delete process.env[N8N_API_KEY_VAR];
});

describe("the address of the instance", () => {
  test("accepts an n8n Cloud address and reduces it to its bare origin", () => {
    expect(validateN8nBaseUrl("https://anthony.app.n8n.cloud")).toBe("https://anthony.app.n8n.cloud");
    expect(validateN8nBaseUrl("https://Anthony.App.N8N.Cloud/")).toBe("https://anthony.app.n8n.cloud");
  });

  test("rejects an address that is not a bare https origin of a name", () => {
    expect(() => validateN8nBaseUrl("http://anthony.app.n8n.cloud")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://anthony.app.n8n.cloud:5678")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://93.184.216.34")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://localhost")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://user:pass@anthony.app.n8n.cloud")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://anthony.app.n8n.cloud/home")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://anthony.app.n8n.cloud/?x=1")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://anthony.app.n8n.cloud/#top")).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("")).toThrow(ConnectorError);
  });

  test("keeps the address outside n8n Cloud for the environment variable only", () => {
    expect(() => validateN8nBaseUrl("https://n8n.internal.example.test")).toThrow(ConnectorError);
    expect(validateN8nBaseUrl("https://N8N.Internal.Example.Test", { allowCustomHost: true })).toBe(
      "https://n8n.internal.example.test",
    );
    // Even by hand at launch, an IP address and a local name stay refused.
    expect(() => validateN8nBaseUrl("https://93.184.216.34", { allowCustomHost: true })).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("https://localhost", { allowCustomHost: true })).toThrow(ConnectorError);
    expect(() => validateN8nBaseUrl("http://n8n.internal.example.test", { allowCustomHost: true })).toThrow(ConnectorError);
  });
});

describe("the host behind the address", () => {
  const privateCases: Array<[string, { address: string; family: number }]> = [
    ["loopback.app.n8n.cloud", { address: "127.0.0.1", family: 4 }],
    ["ten.app.n8n.cloud", { address: "10.0.0.5", family: 4 }],
    ["one-nine-two.app.n8n.cloud", { address: "192.168.1.20", family: 4 }],
    ["link.app.n8n.cloud", { address: "169.254.10.10", family: 4 }],
    ["v6.app.n8n.cloud", { address: "::1", family: 6 }],
  ];

  test("refuses a host that resolves to a loopback, private or reserved address", async () => {
    for (const [name, record] of privateCases) {
      const origin = `https://${name}`;
      let lookups = 0;
      const dns = async () => {
        lookups += 1;
        return [record];
      };
      await expect(assertPublicN8nHost(origin, dns)).rejects.toThrow(ConnectorError);
      // A refusal is never cached: the host is looked at again next time.
      await expect(assertPublicN8nHost(origin, dns)).rejects.toThrow(ConnectorError);
      expect(lookups).toBe(2);
    }
  });

  test("refuses a name that does not resolve", async () => {
    const failing = async () => {
      throw new Error("no such name");
    };
    await expect(assertPublicN8nHost("https://gone.app.n8n.cloud", failing)).rejects.toThrow(ConnectorError);
    const empty = async () => [];
    await expect(assertPublicN8nHost("https://void.app.n8n.cloud", empty)).rejects.toThrow(ConnectorError);
  });

  test("accepts a public address and keeps the answer for a minute", async () => {
    let lookups = 0;
    const dns = async () => {
      lookups += 1;
      return PUBLIC_V4;
    };
    await assertPublicN8nHost("https://cached.app.n8n.cloud", dns);
    await assertPublicN8nHost("https://cached.app.n8n.cloud", dns);
    expect(lookups).toBe(1);
    const v6 = async () => [{ address: "2606:4700:4700::1111", family: 6 }];
    await assertPublicN8nHost("https://v6public.app.n8n.cloud", v6);
  });
});

describe("the shapes the connector checks by hand", () => {
  test("an id of a workflow or of an execution is digits or a UUID", () => {
    expect(isN8nId("42")).toBe(true);
    expect(isN8nId("a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d")).toBe(true);
    expect(isN8nId("a1b2c3d4e5f64a7b8c9d0e1f2a3b4c5d")).toBe(false);
    expect(isN8nId("../secret")).toBe(false);
    expect(isN8nId("")).toBe(false);
  });

  test("a webhook path keeps its segments simple", () => {
    expect(validateWebhookPath("/order-alerts/run1")).toBe("order-alerts/run1");
    expect(validateWebhookPath("hook_1.v2~x")).toBe("hook_1.v2~x");
    expect(validateWebhookPath("x".repeat(200))).toHaveLength(200);
    expect(() => validateWebhookPath("a..b")).toThrow(ConnectorError);
    expect(() => validateWebhookPath("a/b/c d")).toThrow(ConnectorError);
    expect(() => validateWebhookPath("hook:listen")).toThrow(ConnectorError);
    expect(() => validateWebhookPath(".")).toThrow(ConnectorError);
    expect(() => validateWebhookPath("")).toThrow(ConnectorError);
    expect(() => validateWebhookPath("x".repeat(201))).toThrow(ConnectorError);
  });
});

describe("the n8n connector", () => {
  test("says where it stands, keeps the answer a minute, and stays quiet without a key", async () => {
    let moment = 1_000_000;
    const { calls, fetcher, header } = recordingFetcher((url) => {
      expect(url).toBe(`${CLOUD_ORIGIN}/api/v1/workflows?limit=1`);
      return json({ data: [], nextCursor: null });
    });
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns, now: () => moment });

    const idle = await new N8nConnector(host(CLOUD_ORIGIN, null), { fetch: fetcher, dnsLookup: publicDns }).status();
    expect(idle).toEqual({ configured: false, connected: false, baseUrl: null, lastError: null });
    expect(calls.length).toBe(0);

    const up = await connector.status();
    expect(up).toEqual({ configured: true, connected: true, baseUrl: CLOUD_ORIGIN, lastError: null });
    expect(header(calls[0], "X-N8N-API-KEY")).toBe(API_KEY);

    moment += 30_000;
    await connector.status();
    expect(calls.length).toBe(1);
    moment += 61_000;
    await connector.status();
    expect(calls.length).toBe(2);
  });

  test("says a refusal of the key without throwing, and carries the status on a real call", async () => {
    const { calls, fetcher } = recordingFetcher(() => json({ message: "API key invalid" }, 401));
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    const down = await connector.status();
    expect(down.configured).toBe(true);
    expect(down.connected).toBe(false);
    expect(down.lastError).toBe("n8n refused the API key");

    const error = await connector.listWorkflows().then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).status).toBe(401);
    expect(calls.length).toBe(2);
  });

  test("refuses an instance that lives on a private machine, before any request", async () => {
    const { calls, fetcher } = recordingFetcher(() => json({ data: [], nextCursor: null }));
    const localDns = async () => [{ address: "10.0.0.5", family: 4 }];
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: localDns });

    const down = await connector.status();
    expect(down.configured).toBe(true);
    expect(down.connected).toBe(false);
    expect(down.lastError).toContain("private or reserved");
    expect(calls.length).toBe(0);

    await expect(connector.listWorkflows()).rejects.toThrow(ConnectorError);
    await expect(connector.callWebhook({ path: "hook" })).rejects.toThrow(ConnectorError);
    expect(calls.length).toBe(0);
  });

  test("lists the workflows page after page, and reads an empty answer as none", async () => {
    const pages = [
      {
        data: [
          {
            id: "42",
            name: "Order alerts",
            active: true,
            updatedAt: "2026-12-13T10:00:00.000Z",
            nodes: [{ name: "Webhook" }, { name: "Slack" }],
          },
        ],
        nextCursor: "c2",
      },
      { data: [{ id: "7", name: "Inbox digest", active: false, updatedAt: null, nodes: [] }], nextCursor: null },
    ];
    const { calls, fetcher } = recordingFetcher((url) => json(url.includes("cursor=c2") ? pages[1] : pages[0]));
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    const workflows = await connector.listWorkflows();
    expect(workflows).toEqual([
      { id: "42", name: "Order alerts", active: true, updatedAt: "2026-12-13T10:00:00.000Z", nodes: ["Webhook", "Slack"] },
      { id: "7", name: "Inbox digest", active: false, updatedAt: null, nodes: [] },
    ]);
    expect(calls[0]?.url).toBe(`${CLOUD_ORIGIN}/api/v1/workflows?limit=100`);
    expect(calls[1]?.url).toBe(`${CLOUD_ORIGIN}/api/v1/workflows?limit=100&cursor=c2`);

    // A list route that answers 204 with no body reads as no workflows.
    const empty = recordingFetcher(() => new Response(null, { status: 204 }));
    const quiet = new N8nConnector(host("https://empty.app.n8n.cloud"), { fetch: empty.fetcher, dnsLookup: publicDns });
    expect(await quiet.listWorkflows()).toEqual([]);
  });

  test("turns a workflow on with one PATCH that carries the key", async () => {
    const { calls, fetcher, header } = recordingFetcher((url, init) => {
      expect(url).toBe(`${CLOUD_ORIGIN}/api/v1/workflows/42`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(String(init.body))).toEqual({ active: true });
      return json({
        id: "42",
        name: "Order alerts",
        active: true,
        updatedAt: "2026-12-13T11:00:00.000Z",
        nodes: [{ name: "Webhook" }],
      });
    });
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    const workflow = await connector.setWorkflowActive("42", true);
    expect(workflow).toEqual({
      id: "42",
      name: "Order alerts",
      active: true,
      updatedAt: "2026-12-13T11:00:00.000Z",
      nodes: ["Webhook"],
    });
    expect(header(calls[0], "X-N8N-API-KEY")).toBe(API_KEY);

    await expect(connector.setWorkflowActive("../secret", true)).rejects.toThrow(ConnectorError);
    expect(calls.length).toBe(1);
  });

  test("lists the executions of a workflow with its filters", async () => {
    const { fetcher } = recordingFetcher((url) => {
      expect(url).toBe(`${CLOUD_ORIGIN}/api/v1/executions?limit=2&workflowId=42`);
      return json({
        data: [
          {
            id: "9001",
            workflowId: "42",
            status: "success",
            startedAt: "2026-12-13T09:00:00.000Z",
            stoppedAt: "2026-12-13T09:00:03.000Z",
            mode: "trigger",
          },
          {
            id: "9002",
            workflowId: "42",
            status: "running",
            startedAt: "2026-12-13T09:05:00.000Z",
            stoppedAt: null,
            mode: "webhook",
          },
        ],
        nextCursor: null,
      });
    });
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    expect(await connector.listExecutions({ workflowId: "42", limit: 2 })).toEqual([
      {
        id: "9001",
        workflowId: "42",
        status: "success",
        startedAt: "2026-12-13T09:00:00.000Z",
        stoppedAt: "2026-12-13T09:00:03.000Z",
        mode: "trigger",
      },
      { id: "9002", workflowId: "42", status: "running", startedAt: "2026-12-13T09:05:00.000Z", stoppedAt: null, mode: "webhook" },
    ]);
    await expect(connector.listExecutions({ workflowId: "not an id" })).rejects.toThrow(ConnectorError);
  });

  test("reads one execution with its data", async () => {
    const { fetcher } = recordingFetcher((url) => {
      expect(url).toBe(`${CLOUD_ORIGIN}/api/v1/executions/9001?includeData=true`);
      return json({
        id: "9001",
        workflowId: "42",
        status: "error",
        startedAt: "2026-12-13T09:00:00.000Z",
        stoppedAt: "2026-12-13T09:00:01.000Z",
        mode: "webhook",
        data: { resultData: { error: { message: "Slack refused" } } },
      });
    });
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    const { execution, data } = await connector.getExecution("9001");
    expect(execution.id).toBe("9001");
    expect(execution.status).toBe("error");
    expect(execution.mode).toBe("webhook");
    expect(data).toEqual({ resultData: { error: { message: "Slack refused" } } });
    await expect(connector.getExecution("nope")).rejects.toThrow(ConnectorError);
  });

  test("posts to the webhook of the validated origin and answers what it said", async () => {
    const { calls, fetcher } = recordingFetcher((url) => {
      expect(url).toBe(`${CLOUD_ORIGIN}/webhook/order-alerts/run1`);
      return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    });
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    const answered = await connector.callWebhook({ path: "/order-alerts/run1", data: { hello: "world" } });
    expect(answered).toEqual({ status: 200, body: "ok" });
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ hello: "world" });
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    // The key does not travel to a webhook: the executions of the workflow would record it.
    expect(headers["X-N8N-API-KEY"]).toBeUndefined();

    // A workflow that is off, or one that crashed, says so by its status.
    const refused = recordingFetcher(() => new Response("webhook not registered", { status: 404 }));
    const quiet = new N8nConnector(host("https://quiet.app.n8n.cloud"), { fetch: refused.fetcher, dnsLookup: publicDns });
    expect(await quiet.callWebhook({ path: "nowhere" })).toEqual({ status: 404, body: "" });
  });

  test("refuses a webhook path that could leave the origin, before any request", async () => {
    const { calls, fetcher } = recordingFetcher(() => json({ data: [], nextCursor: null }));
    const connector = new N8nConnector(host(), { fetch: fetcher, dnsLookup: publicDns });
    await expect(connector.callWebhook({ path: "../admin" })).rejects.toThrow(ConnectorError);
    await expect(connector.callWebhook({ path: "https://evil.example.test/hook" })).rejects.toThrow(ConnectorError);
    await expect(connector.callWebhook({ path: "" })).rejects.toThrow(ConnectorError);
    expect(calls.length).toBe(0);
  });

  test("talks to the host of the environment variable when it is set, and to no other", async () => {
    const { calls, fetcher } = recordingFetcher((url) => json({ data: [], nextCursor: null }));
    const connector = new N8nConnector(host(CLOUD_ORIGIN), {
      fetch: fetcher,
      dnsLookup: publicDns,
      env: { [N8N_BASE_URL_VAR]: "https://n8n.internal.example.test" },
    });
    expect(await connector.listWorkflows()).toEqual([]);
    expect(calls[0]?.url).toBe("https://n8n.internal.example.test/api/v1/workflows?limit=100");

    const wrong = new N8nConnector(host(CLOUD_ORIGIN), {
      fetch: fetcher,
      dnsLookup: publicDns,
      env: { [N8N_BASE_URL_VAR]: "http://n8n.internal.example.test" },
    });
    const down = await wrong.status();
    expect(down.configured).toBe(true);
    expect(down.connected).toBe(false);
    expect(down.lastError).toContain("https");
  });
});
