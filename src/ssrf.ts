import type { LookupAddress, LookupOptions } from "node:dns";
import { lookup } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";

import { errorMessage } from "./errors.js";

// Addresses an untrusted fetch must not connect to. IPv4-mapped IPv6 is judged by the
// embedded IPv4. NAT64's well-known prefix (64:ff9b::/96) is too, so a public host
// reached through DNS64 still works. Deprecated transition ranges are blocked as a
// whole: 6to4, Teredo, IPv4-compatible, the local NAT64 prefix, site-local, and 6bone.
const blocked = new BlockList();
blocked.addSubnet("0.0.0.0", 8, "ipv4");
blocked.addSubnet("10.0.0.0", 8, "ipv4");
blocked.addSubnet("100.64.0.0", 10, "ipv4");
blocked.addSubnet("127.0.0.0", 8, "ipv4");
blocked.addSubnet("169.254.0.0", 16, "ipv4");
blocked.addSubnet("172.16.0.0", 12, "ipv4");
blocked.addSubnet("192.0.0.0", 24, "ipv4");
blocked.addSubnet("192.0.2.0", 24, "ipv4");
blocked.addSubnet("192.88.99.0", 24, "ipv4");
blocked.addSubnet("192.168.0.0", 16, "ipv4");
blocked.addSubnet("198.18.0.0", 15, "ipv4");
blocked.addSubnet("198.51.100.0", 24, "ipv4");
blocked.addSubnet("203.0.113.0", 24, "ipv4");
blocked.addSubnet("224.0.0.0", 4, "ipv4");
blocked.addSubnet("240.0.0.0", 4, "ipv4");
blocked.addSubnet("::", 96, "ipv6");
blocked.addSubnet("64:ff9b:1::", 48, "ipv6");
blocked.addSubnet("100::", 64, "ipv6");
blocked.addSubnet("2001::", 32, "ipv6");
blocked.addSubnet("2001:2::", 48, "ipv6");
blocked.addSubnet("2001:10::", 28, "ipv6");
blocked.addSubnet("2001:20::", 28, "ipv6");
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("3ffe::", 16, "ipv6");
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("fec0::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");

export type ResolveHost = (hostname: string) => Promise<string[]>;

export class NonPublicAddressError extends Error {
  readonly code = "ENOTPUBLIC";

  constructor(hostname: string, addresses: string[]) {
    super(
      addresses.length > 0
        ? `${hostname} resolves to a non-public address (${addresses.join(", ")})`
        : `${hostname} is not a public host`,
    );
    this.name = "NonPublicAddressError";
  }
}

export class HostLookupError extends Error {
  readonly code = "EHOSTLOOKUP";

  constructor(hostname: string, cause: unknown) {
    super(`Could not resolve ${hostname}: ${errorMessage(cause)}`);
    this.name = "HostLookupError";
  }
}

export type ConnectFailure =
  | { kind: "non-public"; message: string }
  | { kind: "lookup"; message: string }
  | { kind: "other"; message: string };

export function classifyConnectError(err: unknown): ConnectFailure {
  for (const item of walkErrors(err)) {
    if (item.code === "ENOTPUBLIC" || item.name === "NonPublicAddressError" || item.message.includes("non-public address") || item.message.includes("is not a public host")) {
      return { kind: "non-public", message: item.message };
    }
    if (item.code === "EHOSTLOOKUP" || item.name === "HostLookupError" || item.message.startsWith("Could not resolve ")) {
      return { kind: "lookup", message: item.message };
    }
  }
  return { kind: "other", message: errorMessage(err) };
}

export function isPrivateAddress(ip: string): boolean {
  const host = normalizeHost(ip);
  if (!host) return true;
  const family = isIP(host);
  if (family === 4) return blocked.check(host, "ipv4");
  if (family !== 6) return true;
  const groups = parseIpv6(host);
  if (!groups) return true;
  if (isIpv4Mapped(groups)) return isPrivateAddress(ipv4FromGroups(groups[6] ?? 0, groups[7] ?? 0));
  if (groups.slice(0, 6).every((group) => group === 0)) return true;
  if (isWellKnownNat64(groups)) return isPrivateAddress(ipv4FromGroups(groups[6] ?? 0, groups[7] ?? 0));
  return blocked.check(host, "ipv6");
}

export function assertPublicLiteral(hostname: string): void {
  const host = normalizeHost(hostname);
  if (!host || (isIP(host) !== 0 && isPrivateAddress(host))) {
    throw new NonPublicAddressError(host || hostname, host && isIP(host) !== 0 ? [host] : []);
  }
}

export function normalizeHost(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  const zone = host.indexOf("%");
  if (zone !== -1) host = host.slice(0, zone);
  return host;
}

// Named pinnedLookup so connect-time resolution is visible to tests. Node does not
// call lookup for a literal IP, so callers also check those before connecting.
export function createPinnedLookup(resolveHost: ResolveHost): LookupFunction {
  function pinnedLookup(
    hostname: string,
    options: LookupOptions,
    callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ): void {
    let opts = options;
    let done = callback;
    if (typeof opts === "function") {
      done = opts as typeof callback;
      opts = {};
    }
    const family = typeof opts.family === "number" ? opts.family : 0;
    const wantAll = opts.all === true;
    const host = normalizeHost(hostname);
    resolveHost(host).then(
      (addresses) => {
        const failure = rejectOrSelect(host, addresses, family);
        if (failure) {
          done(failure, "", 0);
          return;
        }
        const records = publicRecords(addresses, family);
        if (wantAll) done(null, records);
        else done(null, records[0]?.address ?? "", records[0]?.family ?? 4);
      },
      (err) => {
        done(err instanceof HostLookupError || err instanceof NonPublicAddressError ? err : new HostLookupError(host, err), "", 0);
      },
    );
  }
  return pinnedLookup as LookupFunction;
}

/**
 * System lookup (getaddrinfo). Node offers no way to cancel it: it runs on a
 * libuv worker thread until the OS resolver answers or gives up. With a signal,
 * the promise rejects as soon as the signal aborts and the late answer is
 * dropped; the thread itself is only released when the resolver returns or the
 * process exits.
 */
export async function defaultResolveHost(hostname: string, signal?: AbortSignal): Promise<string[]> {
  const host = normalizeHost(hostname);
  if (isIP(host)) return [host];
  if (!signal) return (await lookup(host, { all: true, verbatim: true })).map((record) => record.address);
  if (signal.aborted) throw signal.reason;
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const records = await Promise.race([lookup(host, { all: true, verbatim: true }), aborted]);
    return records.map((record) => record.address);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export type HostStatus =
  | { ok: true; addresses: string[] }
  | { ok: false; reason: string; privateHost: boolean };

export async function publicHostStatus(
  hostname: string,
  resolveHost: (hostname: string) => Promise<string[]>,
): Promise<HostStatus> {
  const host = normalizeHost(hostname);
  if (!host) return { ok: false, reason: "URL has no host", privateHost: true };
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal" ||
    host === "metadata.internal"
  ) {
    return { ok: false, reason: `${host} is not a public host`, privateHost: true };
  }
  let addresses: string[];
  try {
    addresses = await resolveHost(host);
  } catch (err) {
    return { ok: false, reason: `Could not resolve ${host}: ${errorMessage(err)}`, privateHost: false };
  }
  if (addresses.length === 0) return { ok: false, reason: `No addresses for ${host}`, privateHost: false };
  const bad = addresses.filter((address) => isPrivateAddress(address));
  if (bad.length > 0) {
    return {
      ok: false,
      reason: `${host} resolves to a non-public address (${bad.join(", ")})`,
      privateHost: true,
    };
  }
  return { ok: true, addresses };
}

function rejectOrSelect(hostname: string, addresses: string[], family: number): NodeJS.ErrnoException | null {
  const normalized = addresses.map((address) => normalizeHost(address)).filter((address) => address !== "");
  if (normalized.length === 0) return new HostLookupError(hostname, "no addresses");
  const bad = normalized.filter((address) => isPrivateAddress(address));
  if (bad.length > 0) return new NonPublicAddressError(hostname, bad);
  if (publicRecords(normalized, family).length === 0) {
    return new HostLookupError(hostname, `no address in family ${family}`);
  }
  return null;
}

function publicRecords(addresses: string[], family: number): LookupAddress[] {
  return addresses
    .map((address) => normalizeHost(address))
    .filter((address) => isIP(address) !== 0 && !isPrivateAddress(address))
    .filter((address) => (family !== 4 && family !== 6) || isIP(address) === family)
    .map((address) => ({ address, family: isIP(address) }));
}

function walkErrors(err: unknown): { name: string; code?: string; message: string }[] {
  const found: { name: string; code?: string; message: string }[] = [];
  const pending = [err];
  const seen = new Set<unknown>();
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const record = current as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown; errors?: unknown };
    found.push({
      name: typeof record.name === "string" ? record.name : "",
      code: typeof record.code === "string" ? record.code : undefined,
      message: typeof record.message === "string" ? record.message : errorMessage(current),
    });
    if ("cause" in record) pending.push(record.cause);
    if (Array.isArray(record.errors)) pending.push(...record.errors);
  }
  return found;
}

function isIpv4Mapped(groups: number[]): boolean {
  return groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
}

function isWellKnownNat64(groups: number[]): boolean {
  return groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0);
}

function ipv4FromGroups(hi: number, lo: number): string {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function parseIpv6(host: string): number[] | null {
  const halves = host.split("::");
  if (halves.length > 2) return null;
  if (halves.length === 1) {
    const groups = parseGroups(host);
    return groups && groups.length === 8 ? groups : null;
  }
  const head = parseGroups(halves[0] ?? "");
  const tail = parseGroups(halves[1] ?? "");
  if (!head || !tail || head.length + tail.length > 7) return null;
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

function parseGroups(part: string): number[] | null {
  if (part === "") return [];
  const pieces = part.split(":");
  const groups: number[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i] ?? "";
    if (piece.includes(".")) {
      if (i !== pieces.length - 1) return null;
      const nums = piece.split(".");
      if (nums.length !== 4) return null;
      const bytes: number[] = [];
      for (const num of nums) {
        if (!/^\d{1,3}$/.test(num)) return null;
        const value = Number(num);
        if (value > 255) return null;
        bytes.push(value);
      }
      groups.push(((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0), ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0));
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
    groups.push(Number.parseInt(piece, 16));
  }
  return groups;
}
