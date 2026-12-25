import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { ConnectorError } from "./connector-error";
import { isPrivateOrReservedAddress } from "./net-guard";

/**
 * The check every connector makes before it sends a key to an address the owner typed, and the
 * check the push notifier makes before it sends a message to the endpoint of a subscription: the
 * host is resolved, and refused when any address it resolves to is loopback, private, reserved,
 * or one of the addresses of this machine, or when the name does not resolve, or when the name is
 * one of the local network. An address is checked here and the request is made right after, so
 * the answer of the name server is trusted for that time only: it is never kept longer than a
 * minute, per name.
 */

export type HostLookup = (host: string) => Promise<{ address: string; family: number }[]>;

/** How long a positive answer about a host stays good, in the cache of the module. */
const HOST_CACHE_TTL_MS = 60_000;

/**
 * The names of the local network: the loopback name, the endings mDNS and the routers of a home
 * hand out, and the endings the RFCs 2606 and 6761 keep for tests, documentation and Tor, which
 * no public service answers to. A push service is none of these, and a request to one would stay
 * inside the walls of the machine or of its network.
 */
const LOCAL_NAMES_EXACT = new Set(["localhost"]);
const LOCAL_NAME_SUFFIXES = [".local", ".internal", ".home", ".lan", ".localhost", ".test", ".invalid", ".example", ".onion"];

/** The names already checked as public, with the moment each answer was given. */
const publicHosts = new Map<string, number>();

/** How the host of an address is resolved. The DNS when a connector is given nothing else. */
export function lookupHost(host: string): Promise<{ address: string; family: number }[]> {
  return lookup(host, { all: true });
}

/** Forgets the cached answers about the hosts: a test calls it between its cases. */
export function clearPublicHostCache(): void {
  publicHosts.clear();
}

/**
 * The addresses of this machine, IPv4 and IPv6, without their zone index ("%en0"): a host that
 * lands on one of them would call the daemon itself, whatever the ranges say about that address.
 */
function machineAddresses(): Set<string> {
  const found = new Set<string>();
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const nic of interfaces ?? []) {
      found.add(nic.address.toLowerCase().split("%")[0] ?? nic.address.toLowerCase());
    }
  }
  return found;
}

/** Whether a host name is one of the local machine or of its network, by its words alone. */
export function isLocalHostName(host: string): boolean {
  // A trailing dot is the absolute form of a name: "localhost." is still the loopback.
  const name = host.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]?.replace(/\.$/, "") ?? "";
  if (name.length === 0) return true;
  if (LOCAL_NAMES_EXACT.has(name)) return true;
  if (!name.includes(".")) return true;
  return LOCAL_NAME_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/**
 * Resolves a host name and refuses it when it lands anywhere but on public addresses of other
 * machines. A literal address is judged on its ranges alone, before any name server is asked. A
 * positive answer is kept for a minute, per name, and shared by every service that asks, so the
 * check does not turn into its own traffic. The service is named in each refusal.
 */
export async function assertPublicHostName(
  host: string,
  label: string,
  dnsLookup: HostLookup = lookupHost,
  now: () => number = Date.now,
): Promise<void> {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  const checkedAt = publicHosts.get(name);
  const at = now();
  if (checkedAt !== undefined && at - checkedAt < HOST_CACHE_TTL_MS) return;

  const machine = machineAddresses();
  // A literal address: the ranges and the machine say at once, no name server takes part.
  if (isIP(name) !== 0) {
    if (isPrivateOrReservedAddress(name) || machine.has(name)) {
      throw new ConnectorError(`The host of ${label} is a private, reserved or local address`);
    }
    publicHosts.set(name, at);
    return;
  }
  if (isLocalHostName(name)) {
    throw new ConnectorError(`The host of ${label} is a name of the local machine or of its network`);
  }
  let records: { address: string; family: number }[];
  try {
    records = await dnsLookup(name);
  } catch {
    throw new ConnectorError(`The host of ${label} did not resolve`);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new ConnectorError(`The host of ${label} resolved to no address`);
  }
  for (const record of records) {
    const address = record.address.toLowerCase().split("%")[0] ?? record.address.toLowerCase();
    if (isPrivateOrReservedAddress(address) || machine.has(address)) {
      throw new ConnectorError(`The host of ${label} resolved to a private, reserved or local address`);
    }
  }
  publicHosts.set(name, at);
}
