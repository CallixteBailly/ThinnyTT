import { beforeEach, describe, expect, test } from "bun:test";
import { networkInterfaces } from "node:os";
import { ConnectorError } from "../src/connector-error";
import { isPrivateOrReservedAddress } from "../src/net-guard";
import { assertPublicHostName, clearPublicHostCache } from "../src/public-host";

interface Answer {
  address: string;
  family: number;
}

/** Answers what a name resolves to, and counts how many times it was asked. */
function resolver(...answers: Array<Answer[] | Error>) {
  let asked = 0;
  const lookup = async (): Promise<Answer[]> => {
    const next = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    if (next instanceof Error) throw next;
    return next;
  };
  return { lookup, asked: () => asked };
}

async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof ConnectorError ? error.message : String(error);
  }
  return "";
}

describe("the host of an address the daemon is about to call", () => {
  beforeEach(() => clearPublicHostCache());

  test("passes when every address of the name is public", async () => {
    const dns = resolver([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ]);
    await assertPublicHostName("connector.example.org", "OpenConnector", dns.lookup);
    expect(dns.asked()).toBe(1);
  });

  test("is refused when one of its addresses is loopback, private or reserved", async () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.2",
      "172.16.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:192.168.1.2",
    ]) {
      const dns = resolver([
        { address: "93.184.216.34", family: 4 },
        { address, family: address.includes(":") ? 6 : 4 },
      ]);
      expect(await refusal(() => assertPublicHostName("connect.example.org", "OpenConnector", dns.lookup))).toBe(
        "The host of OpenConnector resolved to a private, reserved or local address",
      );
    }
  });

  test("is refused when the name does not resolve, or resolves to nothing", async () => {
    const failed = resolver(new Error("ENOTFOUND"));
    expect(await refusal(() => assertPublicHostName("nothing.example.net", "n8n", failed.lookup))).toBe(
      "The host of n8n did not resolve",
    );
    const empty = resolver([]);
    expect(await refusal(() => assertPublicHostName("void.example.net", "n8n", empty.lookup))).toBe(
      "The host of n8n resolved to no address",
    );
  });

  test("is resolved once a minute per name, by any service that asks", async () => {
    let clock = 1_000_000;
    const dns = resolver([{ address: "93.184.216.34", family: 4 }]);
    await assertPublicHostName("a.example.net", "n8n", dns.lookup, () => clock);
    clock += 59_000;
    await assertPublicHostName("a.example.net", "OpenConnector", dns.lookup, () => clock);
    expect(dns.asked()).toBe(1);
    // The minute over, the name is resolved again.
    clock += 2_000;
    await assertPublicHostName("a.example.net", "OpenConnector", dns.lookup, () => clock);
    expect(dns.asked()).toBe(2);
    // Another name is another question.
    await assertPublicHostName("b.example.net", "OpenConnector", dns.lookup, () => clock);
    expect(dns.asked()).toBe(3);
  });

  test("is refused when the name is one of the local network, before any name server", async () => {
    for (const name of [
      "localhost",
      "localhost.",
      "printer.local",
      "nas.internal",
      "router.home",
      "box.lan",
      "what.localhost",
      "demo.test",
      "nope.invalid",
      "book.example",
      "hidden.onion",
    ]) {
      const dns = resolver([{ address: "93.184.216.34", family: 4 }]);
      expect(await refusal(() => assertPublicHostName(name, "the push service", dns.lookup))).toBe(
        "The host of the push service is a name of the local machine or of its network",
      );
      expect(dns.asked()).toBe(0);
    }
  });

  test("is refused when the name carries no dot: a single word resolves inside the network", async () => {
    const dns = resolver([{ address: "93.184.216.34", family: 4 }]);
    expect(await refusal(() => assertPublicHostName("nas", "the push service", dns.lookup))).toBe(
      "The host of the push service is a name of the local machine or of its network",
    );
    expect(dns.asked()).toBe(0);
  });

  test("is refused when the name resolves to one of the addresses of this machine", async () => {
    // The address of this machine itself is taken as it is: a test cannot write it in advance.
    const own = [...new Set(Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((nic) => nic.address)))]
      .map((address) => address.toLowerCase().split("%")[0] ?? address)
      .filter((address) => address.includes("."));
    expect(own.length).toBeGreaterThan(0);
    for (const address of own) {
      const dns = resolver([{ address, family: 4 }]);
      expect(await refusal(() => assertPublicHostName("self.example.org", "the push service", dns.lookup))).toBe(
        "The host of the push service resolved to a private, reserved or local address",
      );
    }
  });

  test("is refused as a literal private or reserved address, before any name server", async () => {
    for (const host of ["127.0.0.1", "10.0.0.5", "192.168.1.2", "169.254.169.254", "203.0.113.5"]) {
      const dns = resolver([{ address: "93.184.216.34", family: 4 }]);
      expect(await refusal(() => assertPublicHostName(host, "the push service", dns.lookup))).toBe(
        "The host of the push service is a private, reserved or local address",
      );
      expect(dns.asked()).toBe(0);
    }
  });

  test("passes a literal public address, without asking a name server", async () => {
    const dns = resolver([{ address: "93.184.216.34", family: 4 }]);
    await assertPublicHostName("8.8.8.8", "the push service", dns.lookup);
    expect(dns.asked()).toBe(0);
  });
});

describe("the addresses refused as private or reserved", () => {
  test("are every range of IPv4 that is not a public unicast address", () => {
    for (const address of [
      "0.0.0.0",
      "0.1.2.3",
      "10.255.255.255",
      "100.64.0.1",
      "100.127.255.254",
      "127.8.8.8",
      "169.254.169.254",
      "172.16.0.0",
      "172.31.255.255",
      "192.0.0.8",
      "192.0.2.1",
      "192.88.99.1",
      "192.168.0.1",
      "198.18.0.1",
      "198.19.255.255",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.1",
      "239.255.255.255",
      "240.0.0.1",
      "255.255.255.255",
    ]) {
      expect(isPrivateOrReservedAddress(address)).toBe(true);
    }
    for (const address of [
      "1.1.1.1",
      "8.8.8.8",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "192.169.0.1",
      "198.17.255.255",
      "198.20.0.1",
      "198.51.99.1",
      "198.51.101.1",
      "203.0.112.1",
      "203.0.114.1",
    ]) {
      expect(isPrivateOrReservedAddress(address)).toBe(false);
    }
    // Whatever is not an address is refused.
    for (const address of ["", "example.com", "999.1.1.1", "1.2.3", "1.2.3.4.5", "a.b.c.d"]) {
      expect(isPrivateOrReservedAddress(address)).toBe(true);
    }
  });

  test("count the forms of IPv6 that are not a public unicast address, and those that carry an IPv4 inside", () => {
    for (const address of [
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:192.168.1.2",
      "::ffff:7f00:1",
      "::ffff:c0a8:102",
      "::127.0.0.1",
      "::7f00:1",
      "64:ff9b::7f00:1",
      "64:ff9b::c0a8:102",
      // The range of NAT64 for local use is refused whole: its IPv4 address sits elsewhere.
      "64:ff9b:1::a00:5",
      "64:ff9b:1::5db8:d822",
      "64:ff9b:1:1:1:1:5db8:d822",
      "2002:7f00:0001::",
      "2002:c0a8:0102::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "FE80::1",
      "fe90::1",
      "febf::1",
      "fec0::1",
      "fec1::1",
      "ff02::1",
      "ffff::1",
      "2001:db8::1",
      "2001:db8:ffff::1",
      // Teredo (2001::/32) tunnels an IPv4 address inside, like 6to4 does: refused whole.
      "2001:0000::1",
      "2001:0:9d38:6ab4:3088:ad76:3f57:fefe",
      "100::1",
      "not-an-address",
    ]) {
      expect(isPrivateOrReservedAddress(address)).toBe(true);
    }
    for (const address of [
      "2606:2800:220:1:248:1893:25c8:1946",
      "2001:4860:4860::8888",
      "2001:db9::1",
      "2001:db7::1",
      "64:ff9b::5db8:d822",
      "fe7f::1",
      "101::1",
      "2002:5db8:d822::1",
      "::ffff:5db8:d822",
      "::ffff:93.184.216.34",
      "fbff::1",
    ]) {
      expect(isPrivateOrReservedAddress(address)).toBe(false);
    }
  });
});
