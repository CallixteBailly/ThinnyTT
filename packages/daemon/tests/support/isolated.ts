// The daemon suites inject provider responses. A missed mock must never reach a provider.
// Bun's test preload runs before modules that capture globalThis.fetch in constructors.
// The lane of the loopback calls a daemon of the test on this machine, over http or over https
// (the second ear under TLS): a provider is never on the loopback, in either scheme.
const allowLoopback = process.env.THINNY_TEST_LANE === "loopback";
const localHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
const localSchemes = new Set(["http:", "https:"]);
const original = globalThis.fetch;
globalThis.fetch = new Proxy(original, {
  async apply(target, receiver, args: Parameters<typeof fetch>) {
    const [input, init] = args;
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!allowLoopback || !localSchemes.has(url.protocol) || !localHosts.has(url.hostname)) {
      throw new Error("Unmocked network request in an isolated daemon test");
    }
    return Reflect.apply(target, receiver, [input, { ...init, redirect: "manual" }]);
  },
});

export {};
