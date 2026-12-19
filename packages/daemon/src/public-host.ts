import { lookup } from "node:dns/promises";
import { ConnectorError } from "./connector-error";
import { isPrivateOrReservedAddress } from "./net-guard";

/**
 * The check every connector makes before it sends a key to an address the owner typed: the host
 * is resolved, and refused when any address it resolves to is loopback, private or reserved, or
 * when the name does not resolve. An address is checked here and the request is made right after,
 * so the answer of the name server is trusted for that time only: it is never kept longer than a
 * minute, per name.
 */

export type HostLookup = (host: string) => Promise<{ address: string; family: number }[]>;

/** How long a positive answer about a host stays good, in the cache of the module. */
const HOST_CACHE_TTL_MS = 60_000;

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
 * Resolves a host name and refuses it when it lands anywhere but on public addresses. A positive
 * answer is kept for a minute, per name, and shared by every service that asks, so the check does
 * not turn into its own traffic. The service is named in each refusal.
 */
export async function assertPublicHostName(
  host: string,
  label: string,
  dnsLookup: HostLookup = lookupHost,
  now: () => number = Date.now,
): Promise<void> {
  const name = host.toLowerCase();
  const checkedAt = publicHosts.get(name);
  const at = now();
  if (checkedAt !== undefined && at - checkedAt < HOST_CACHE_TTL_MS) return;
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
    if (isPrivateOrReservedAddress(record.address)) {
      throw new ConnectorError(`The host of ${label} resolved to a private or reserved address`);
    }
  }
  publicHosts.set(name, at);
}
