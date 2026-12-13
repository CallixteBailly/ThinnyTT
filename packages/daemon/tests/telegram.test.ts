import { describe, expect, test } from "bun:test";
import { TELEGRAM_MESSAGE_MAX_CHARS, TelegramChannel, isBotToken, parseUpdates } from "../src/telegram";

// An invented token, written in two parts so that it reads as none: it opens nothing.
const TOKEN = ["123456789", "fake-telegram-bot-token-for-tests-only-0000"].join(":");

/** A message as the Bot API gives it. */
function update(updateId: number, chatId: number, name: string, text: string) {
  return { update_id: updateId, message: { message_id: updateId, date: 1, chat: { id: chatId, type: "private", first_name: name }, text } };
}

type Call = { path: string; body: Record<string, unknown> };

/** Stands in for the Bot API: records each call and answers as `answers` says. */
function botApi(answers: {
  updates?: (call: number) => unknown[];
  statusOf?: (path: string) => number;
} = {}) {
  const calls: Call[] = [];
  const countOf = new Map<string, number>();
  const fetcher = async (input: string, init?: RequestInit) => {
    const path = input.split("/").at(-1)!;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ path, body });
    const call = countOf.get(path) ?? 0;
    countOf.set(path, call + 1);
    const status = answers.statusOf?.(path) ?? 200;
    if (status !== 200) return new Response("refused", { status });
    const ok = (result: unknown) =>
      new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { "content-type": "application/json" } });
    if (path === "getUpdates") return ok(answers.updates?.(call) ?? []);
    if (path === "getMe") return ok({ id: 77, is_bot: true, first_name: "Thinny", username: "thinny_test_bot" });
    return ok({ message_id: 1 });
  };
  const sent = () => calls.filter((call) => call.path === "sendMessage").map((call) => call.body);
  return { calls, fetcher, sent };
}

describe("the token of a Telegram bot", () => {
  test("is recognised by its shape, and refused otherwise", () => {
    expect(isBotToken(TOKEN)).toBe(true);
    for (const other of ["", "123456789", "fake-saved-key-for-tests", `../${TOKEN}`, `${TOKEN}/sendMessage`, "12:abc"]) {
      expect(isBotToken(other)).toBe(false);
    }
  });
});

describe("what the Bot API gives the channel", () => {
  test("keeps the messages that carry a text, in order, and leaves the rest", () => {
    const messages = parseUpdates([
      update(10, 42, "Anthony", "Bonjour"),
      { update_id: 11, edited_message: { message_id: 1, date: 1, chat: { id: 42, type: "private" }, text: "Corrigé" } },
      update(12, 43, "", ""),
      update(13, -100, "", "Dans un groupe"),
    ]);
    expect(messages).toEqual([
      { updateId: 10, chat: { id: 42, name: "Anthony" }, text: "Bonjour" },
      { updateId: 13, chat: { id: -100, name: "" }, text: "Dans un groupe" },
    ]);
    expect(parseUpdates(null)).toEqual([]);
  });
});

describe("a Telegram channel", () => {
  function hostOf(options: { token?: string | null; allowed?: number[]; answer?: string } = {}) {
    const answered: Array<{ text: string; chatId: number }> = [];
    const unknown: Array<{ id: number; name: string }> = [];
    const host = {
      token: async () => ("token" in options ? options.token : TOKEN) ?? null,
      allowedChats: () => options.allowed ?? [42],
      answer: async (text: string, chat: { id: number }) => {
        answered.push({ text, chatId: chat.id });
        return options.answer ?? "Réponse de l'assistant";
      },
      unknownChat: (chat: { id: number; name: string }) => {
        unknown.push(chat);
      },
    };
    return { host, answered, unknown };
  }

  test("serves an allowed conversation: its message goes to the host, and the answer goes back", async () => {
    const api = botApi({ updates: (call) => (call === 0 ? [update(500, 42, "Anthony", "Quel temps fait-il ?")] : []) });
    const { host, answered } = hostOf();
    const channel = new TelegramChannel(host, { fetch: api.fetcher });

    expect(await channel.poll()).toBe(1);
    expect(answered).toEqual([{ text: "Quel temps fait-il ?", chatId: 42 }]);
    expect(api.sent()).toEqual([{ chat_id: 42, text: "Réponse de l'assistant" }]);
    // The next poll starts after what was read: nothing is answered twice.
    await channel.poll();
    expect(api.calls.find((call) => call.path === "getUpdates" && call.body.offset === 501)).toBeDefined();
    expect(api.sent()).toHaveLength(1);
  });

  test("ignores a conversation that is not allowed, and reports it", async () => {
    const api = botApi({ updates: () => [update(1, 42, "Anthony", "Bonjour"), update(2, 999, "Quelqu'un", "Lance une mission")] });
    const { host, answered, unknown } = hostOf();
    const channel = new TelegramChannel(host, { fetch: api.fetcher });

    expect(await channel.poll()).toBe(2);
    expect(answered).toEqual([{ text: "Bonjour", chatId: 42 }]);
    expect(unknown).toEqual([{ id: 999, name: "Quelqu'un" }]);
    // Nothing goes back to the stranger, not even a refusal.
    expect(api.sent()).toEqual([{ chat_id: 42, text: "Réponse de l'assistant" }]);
  });

  test("asks nothing, and answers nothing, without a token", async () => {
    const api = botApi();
    const { host } = hostOf({ token: null });
    const channel = new TelegramChannel(host, { fetch: api.fetcher });

    expect(await channel.poll()).toBe(0);
    expect(await channel.send(42, "Un récap")).toBe(false);
    expect(await channel.me()).toBeNull();
    expect(api.calls).toEqual([]);
  });

  test("says Telegram refused, without ever putting the token in what it says", async () => {
    const api = botApi({ statusOf: (path) => (path === "getUpdates" ? 401 : 403) });
    const { host } = hostOf();
    const channel = new TelegramChannel(host, { fetch: api.fetcher });

    await expect(channel.poll()).rejects.toThrow("Telegram answered 401");
    await expect(channel.poll()).rejects.not.toThrow(TOKEN);
    expect(await channel.send(42, "Un récap")).toBe(false);
    expect(await channel.me()).toBeNull();
  });

  test("names the bot as Telegram knows it", async () => {
    const api = botApi();
    const { host } = hostOf();
    const channel = new TelegramChannel(host, { fetch: api.fetcher });
    expect(await channel.me()).toEqual({ id: 77, name: "Thinny" });
  });

  test("stops polling when it is stopped, even with a request in the air", async () => {
    const { host } = hostOf();
    let calls = 0;
    const fetcher = async (input: string, init?: RequestInit): Promise<Response> => {
      calls += 1;
      // A long poll that ends only when its signal is aborted.
      await new Promise<void>((resolve) => {
        if (init?.signal?.aborted) resolve();
        else init?.signal?.addEventListener("abort", () => resolve());
      });
      return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 });
    };
    const channel = new TelegramChannel(host, { fetch: fetcher, idleMs: 10 });
    channel.start();
    await Bun.sleep(30);
    expect(calls).toBeGreaterThan(0);
    const before = Date.now();
    await channel.stop();
    expect(Date.now() - before).toBeLessThan(1000);
    const stopped = calls;
    await Bun.sleep(40);
    expect(calls).toBe(stopped);
  });

  test("cuts a text Telegram would refuse", async () => {
    const api = botApi();
    const { host } = hostOf();
    const channel = new TelegramChannel(host, { fetch: api.fetcher });
    await channel.send(42, "x".repeat(TELEGRAM_MESSAGE_MAX_CHARS * 2));
    expect(String(api.sent()[0]!.text).length).toBe(TELEGRAM_MESSAGE_MAX_CHARS);
  });
});
