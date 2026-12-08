import { spawnSync } from "node:child_process";
import dns from "node:dns";
import http from "node:http";
import { isIP, type AddressInfo } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import tls from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { checkLink } from "../src/engine.js";
import { CheckError } from "../src/errors.js";
import { fetchLimited } from "../src/http.js";
import { isPrivateAddress } from "../src/ssrf.js";
import { testDeps } from "./helpers.js";
import { nativeFetch } from "./setup.js";

const PINNED_V4 = "1.2.3.4";
const PINNED_V6 = "2606:4700:4700::64";
const LOCAL = new Set([PINNED_V4, PINNED_V6, "127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const NEWLY_BLOCKED: [string, string][] = [
  ["reserved 240/4", "240.0.0.1"],
  ["limited broadcast", "255.255.255.255"],
  ["6to4 anycast", "192.88.99.1"],
  ["IPv4-compatible loopback", "::7f00:1"],
  ["IPv4-compatible public embed", "::808:808"],
  ["IPv4-mapped reserved", "::ffff:240.0.0.1"],
  ["IPv4-mapped 6to4 anycast", "::ffff:192.88.99.1"],
  ["NAT64 loopback", "64:ff9b::7f00:1"],
  ["NAT64 link-local", "64:ff9b::a9fe:a9fe"],
  ["NAT64 reserved", "64:ff9b::f000:1"],
  ["NAT64 6to4 anycast", "64:ff9b::c058:6301"],
  ["local-use NAT64", "64:ff9b:1::1"],
  ["local-use NAT64 public embed", "64:ff9b:1::808:808"],
  ["6to4", "2002:7f00:1::"],
  ["6to4 public embed", "2002:808:808::"],
  ["Teredo", "2001::1"],
  ["IPv6 multicast", "ff02::1"],
  ["IPv6 benchmarking", "2001:2::1"],
  ["IPv6 documentation", "2001:db8::1"],
  ["discard-only", "100::1"],
  ["site-local", "fec0::1"],
  ["ORCHID", "2001:10::1"],
  ["ORCHIDv2", "2001:20::1"],
  ["6bone", "3ffe::1"],
];

const STILL_BLOCKED = [
  "0.1.2.3",
  "10.1.2.3",
  "100.64.0.1",
  "100.100.100.200",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "192.0.2.1",
  "192.168.1.1",
  "198.18.0.1",
  "198.51.100.1",
  "203.0.113.1",
  "224.0.0.1",
  "::1",
  "::",
  "fd00::1",
  "fe80::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "::ffff:f000:1",
  "::ffff:c058:6301",
  "::ffff:10.0.0.1",
  "::ffff:6440:1",
  "::ffff:c612:1",
  "0:0:0:0:0:ffff:7f00:1",
];

const STILL_PUBLIC = [
  "1.1.1.1",
  "8.8.8.8",
  "1.2.3.4",
  "100.63.255.255",
  "100.128.0.1",
  "192.88.98.255",
  "192.88.100.1",
  "198.17.255.255",
  "198.20.0.1",
  "223.255.255.255",
  "::ffff:8.8.8.8",
  "64:ff9b::1.2.3.4",
  "64:ff9b::808:808",
  "2606:4700:4700::1111",
  "2606:4700:4700::64",
  "2001:4860:4860::8888",
];

describe("non-public address ranges", () => {
  it.each(NEWLY_BLOCKED)("blocks %s (%s)", (_label, address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(STILL_BLOCKED)("still blocks %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(STILL_PUBLIC)("still allows %s", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });

  it("allows a compressed IPv4-mapped public address", async () => {
    expect(isPrivateAddress("::ffff:808:808")).toBe(false);
    let called = false;
    const report = await checkLink("http://[::ffff:8.8.8.8]/", testDeps({
      resolveHost: async (hostname) => [hostname.replace(/^\[|\]$/g, "")],
      fetch: async () => {
        called = true;
        return html("ok");
      },
    }));
    expect(called).toBe(true);
    expect(report.signals.map((signal) => signal.id)).not.toContain("url.private-host");
  });

  it.each(NEWLY_BLOCKED)("does not fetch a literal %s", async (_label, address) => {
    let called = false;
    const report = await checkLink(literalUrl(address), testDeps({
      resolveHost: async (hostname) => [hostname.replace(/^\[|\]$/g, "")],
      fetch: async () => {
        called = true;
        return html("ok");
      },
    }));
    expect(called).toBe(false);
    expect(report.signals.map((signal) => signal.id)).toContain("url.private-host");
    expect(report.verdict).not.toBe("legit");
  });
});

describe("lookup failure is not a clean result", () => {
  it("rejects when the resolver throws", async () => {
    let called = false;
    const check = checkLink("https://missing.test/login", testDeps({
      resolveHost: async () => {
        throw new Error("dns timeout");
      },
      fetch: async () => {
        called = true;
        return html("ok");
      },
    }));
    await expect(check).rejects.toBeInstanceOf(CheckError);
    await expect(check).rejects.toMatchObject({ code: "lookup" });
    expect(called).toBe(false);
  });

  it("rejects when the resolver returns no addresses", async () => {
    let called = false;
    await expect(checkLink("https://missing.test/login", testDeps({
      resolveHost: async () => [],
      fetch: async () => {
        called = true;
        return html("ok");
      },
    }))).rejects.toMatchObject({ code: "lookup" });
    expect(called).toBe(false);
  });
});

describe("pinned public connections", () => {
  const added: string[] = [];

  beforeAll(() => {
    ensureLocal(PINNED_V4, 32, added);
    ensureLocal(PINNED_V6, 128, added);
    assertRoutedLocal(PINNED_V4);
    assertRoutedLocal(PINNED_V6);
  });

  afterAll(() => {
    for (const cidr of added) runIp(["addr", "del", cidr, "dev", "lo"]);
  });

  it("connects to the address from the check, not a later system lookup", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async (names) => {
        const report = await checkLink(`http://rebind.test:${port}/`, testDeps({
          resolveHost: scripted({ "*": [PINNED_V4] }),
        }));
        expect(report.verdict).toBe("legit");
        expect(sawHost(names, "rebind.test")).toBe(false);
        expect(sawHost(names, "rdap.org")).toBe(false);
      });
    });
    expect(loopbackHits(hits)).toEqual([]);
    expect(hits.some((hit) => hit.local === PINNED_V4 && hit.host.startsWith("rebind.test"))).toBe(true);
  });

  it("refuses a name that is public at check time and loopback at connect time", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async (names) => {
        const report = await checkLink(`http://rebind.test:${port}/`, testDeps({
          resolveHost: scripted({
            "*": [PINNED_V4],
            "rebind.test": { check: [PINNED_V4], connect: ["127.0.0.1"], preflight: 2 },
          }),
        }));
        expect(report.verdict).toBe("high");
        expect(report.signals.map((signal) => signal.id)).toContain("url.private-host");
        expect(sawHost(names, "rebind.test")).toBe(false);
        expect(sawHost(names, "rdap.org")).toBe(false);
      });
    });
    expect(loopbackHits(hits)).toEqual([]);
    expect(hits.some((hit) => hit.url.startsWith("/secret"))).toBe(false);
  });

  it("refuses an IPv6 name that rebinds to loopback between check and connect", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "::1", family: 6 }, async (names) => {
        const report = await checkLink(`http://rebind6.test:${port}/`, testDeps({
          resolveHost: scripted({
            "*": [PINNED_V4],
            "rebind6.test": { check: [PINNED_V6], connect: ["::1"], preflight: 2 },
          }),
        }));
        expect(report.verdict).toBe("high");
        expect(report.signals.map((signal) => signal.id)).toContain("url.private-host");
        expect(sawHost(names, "rebind6.test")).toBe(false);
      });
    });
    expect(loopbackHits(hits)).toEqual([]);
  });

  it("does not follow a redirect to a name that is private at connect time", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async () => {
        const report = await checkLink(`http://start.test:${port}/to-name`, testDeps({
          resolveHost: scripted({
            "*": [PINNED_V4],
            "evil.test": { check: [PINNED_V4], connect: ["127.0.0.1"], preflight: 1 },
          }),
        }));
        expect(report.verdict).toBe("high");
        expect(report.signals.map((signal) => signal.id)).toContain("url.private-host");
      });
    });
    expect(loopbackHits(hits)).toEqual([]);
    expect(hits.some((hit) => hit.url.startsWith("/secret"))).toBe(false);
  });

  it("does not follow a redirect to a literal loopback address", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async () => {
        await expect(fetchLimited(`http://rdap.test:${port}/to-v4`, testDeps({
          resolveHost: scripted({ "*": [PINNED_V4] }),
        }), { redirect: "follow" })).rejects.toThrow(/non-public/i);
      });
    });
    expect(hits.some((hit) => hit.url.startsWith("/domain") || hit.url.startsWith("/to-v4"))).toBe(true);
    expect(hits.some((hit) => hit.url.startsWith("/secret"))).toBe(false);
    expect(loopbackHits(hits)).toEqual([]);
  });

  it("follows a redirect only when the next address is public", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async (names) => {
        const response = await fetchLimited(`http://rdap.test:${port}/to-public`, testDeps({
          resolveHost: scripted({ "*": [PINNED_V4] }),
        }), { redirect: "follow" });
        expect(response.status).toBe(200);
        expect(response.text).toContain("Public documentation");
        expect(sawHost(names, "rdap.test")).toBe(false);
        expect(sawHost(names, "landed.test")).toBe(false);
      });
    });
    expect(loopbackHits(hits)).toEqual([]);
    expect(hits.map((hit) => hit.local)).toEqual([PINNED_V4, PINNED_V4]);
    expect(hits.map((hit) => hit.url.split("?")[0])).toEqual(["/to-public", "/landed"]);
  });

  it("does not follow a redirect to a literal IPv6 loopback address", async () => {
    const hits = await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async () => {
        await expect(fetchLimited(`http://rdap.test:${port}/to-v6`, testDeps({
          resolveHost: scripted({ "*": [PINNED_V4] }),
        }), { redirect: "follow" })).rejects.toThrow(/non-public/i);
      });
    });
    expect(hits.some((hit) => hit.url.startsWith("/secret"))).toBe(false);
    expect(loopbackHits(hits)).toEqual([]);
  });

  it("treats a connect-time lookup failure as an error", async () => {
    await withSite(async (port) => {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async () => {
        await expect(checkLink(`http://lookup-fail.test:${port}/`, testDeps({
          resolveHost: scripted({
            "*": [PINNED_V4],
            "lookup-fail.test": { check: [PINNED_V4], connect: "throw", preflight: 2 },
          }),
        }))).rejects.toMatchObject({ code: "lookup" });
      });
    });
  });

  it("keeps the hostname for TLS SNI while connecting to the pinned address", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "linkvet-sni-"));
    const key = path.join(dir, "key.pem");
    const cert = path.join(dir, "cert.pem");
    const generated = spawnSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-keyout", key, "-out", cert,
      "-days", "1", "-nodes", "-subj", "/CN=sni.test", "-addext", "subjectAltName=DNS:sni.test",
    ], { encoding: "utf8" });
    expect(generated.status, generated.stderr).toBe(0);
    const handshakes: { local: string; servername: string }[] = [];
    const context = tls.createSecureContext({ key: readFileSync(key), cert: readFileSync(cert) });
    const server = tls.createServer({
      key: readFileSync(key),
      cert: readFileSync(cert),
      SNICallback: (servername, callback) => {
        handshakes.push({ local: "", servername });
        callback(null, context);
      },
    });
    server.on("connection", (socket) => {
      handshakes.push({ local: socket.localAddress ?? "", servername: "" });
    });
    server.on("tlsClientError", () => undefined);
    await listen(server, 0, "0.0.0.0");
    const port = (server.address() as AddressInfo).port;
    try {
      await withSystemDns({ address: "127.0.0.1", family: 4 }, async (names) => {
        const report = await checkLink(`https://sni.test:${port}/`, testDeps({
          resolveHost: scripted({ "*": [PINNED_V4] }),
        }));
        expect(report.notes.join(" ")).toMatch(/self-signed certificate/);
        expect(sawHost(names, "sni.test")).toBe(false);
      });
    } finally {
      await close(server);
    }
    expect(handshakes).toEqual(expect.arrayContaining([
      expect.objectContaining({ local: PINNED_V4 }),
      expect.objectContaining({ servername: "sni.test" }),
    ]));
    expect(handshakes.some((hit) => isLoopback(hit.local))).toBe(false);
  });

  it.each([
    ["npm install left-pad", "registry.npmjs.org"],
    ["pip install left-pad", "pypi.org"],
    ["https://github.com/acme/good-lib", "api.github.com"],
  ])("%s does not resolve %s through the system resolver", async (input, host) => {
    await withSystemDns({ address: "127.0.0.1", family: 4 }, async (names) => {
      await expect(checkLink(input, testDeps({
        resolveHost: scripted({ "*": [PINNED_V4] }),
      }))).rejects.toThrow();
      expect(sawHost(names, host)).toBe(false);
    });
  });
});

interface Hit {
  local: string;
  url: string;
  host: string;
}

type AddressRule = string[] | { check: string[]; connect: string[] | "throw"; preflight: number };

function scripted(rules: Record<string, AddressRule>): (hostname: string) => Promise<string[]> {
  const seen = new Map<string, number>();
  return async (hostname) => {
    const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
    if (isIP(host)) {
      if (!LOCAL.has(host) && !isPrivateAddress(host)) throw new Error(`refusing routable literal ${host}`);
      return [host];
    }
    const rule = rules[host] ?? rules["*"];
    if (!rule) throw new Error(`no scripted address for ${host}`);
    const answers = Array.isArray(rule) ? rule : nextAnswers(seen, host, rule);
    for (const address of answers) {
      if (!LOCAL.has(address)) throw new Error(`refusing non-local answer ${address}`);
    }
    return answers;
  };
}

function nextAnswers(seen: Map<string, number>, host: string, rule: Exclude<AddressRule, string[]>): string[] {
  const n = (seen.get(host) ?? 0) + 1;
  seen.set(host, n);
  if (n <= rule.preflight) return rule.check;
  if (rule.connect === "throw") throw new Error("dns timeout");
  return rule.connect;
}

function literalUrl(address: string): string {
  return address.includes(":") ? `http://[${address}]/` : `http://${address}/`;
}

function html(body: string): Response {
  return new Response(`<html><body>${body}</body></html>`, { headers: { "content-type": "text/html" } });
}

function isLoopback(address: string): boolean {
  const host = address.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "::1" || host === "::ffff:127.0.0.1" || host.startsWith("127.");
}

function loopbackHits(hits: Hit[]): Hit[] {
  return hits.filter((hit) => isLoopback(hit.local));
}

function sawHost(names: string[], host: string): boolean {
  return names.some((name) => name.replace(/\.$/, "").toLowerCase() === host);
}

async function withSite(run: (port: number) => Promise<void>): Promise<Hit[]> {
  const hits: Hit[] = [];
  const handler: http.RequestListener = (req, res) => {
    const local = req.socket.localAddress ?? "";
    const url = req.url ?? "/";
    hits.push({ local, url, host: req.headers.host ?? "" });
    if (!LOCAL.has(local) && !isLoopback(local)) {
      res.writeHead(500);
      res.end("unexpected address");
      return;
    }
    if (url.startsWith("/secret")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body>LOOPBACK-SECRET</body></html>");
      return;
    }
    if (url.startsWith("/to-name")) {
      const port = (req.socket.localPort || new URL(`http://${req.headers.host}`).port);
      res.writeHead(302, { location: `http://evil.test:${port}/secret` });
      res.end();
      return;
    }
    if (url.startsWith("/to-v4") || url.startsWith("/domain")) {
      const port = req.socket.localPort;
      res.writeHead(302, { location: `http://127.0.0.1:${port}/secret` });
      res.end();
      return;
    }
    if (url.startsWith("/to-public")) {
      const port = req.socket.localPort;
      res.writeHead(302, { location: `http://landed.test:${port}/landed` });
      res.end();
      return;
    }
    if (url.startsWith("/to-v6")) {
      const port = req.socket.localPort;
      res.writeHead(302, { location: `http://[::1]:${port}/secret` });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html><body><h1>Hello</h1><p>Public documentation.</p></body></html>");
  };
  const v4 = http.createServer(handler);
  const v6 = http.createServer(handler);
  v4.on("clientError", (_err, socket) => socket.destroy());
  v6.on("clientError", (_err, socket) => socket.destroy());
  await listen(v4, 0, "0.0.0.0");
  const port = (v4.address() as AddressInfo).port;
  await listen(v6, port, "::", true);
  try {
    await run(port);
  } finally {
    await close(v4);
    await close(v6);
  }
  return hits;
}

function listen(server: http.Server | tls.Server, port: number, host: string, ipv6Only = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once("error", onError);
    server.listen({ port, host, ipv6Only }, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

function close(server: http.Server | tls.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

async function withSystemDns<T>(
  sink: { address: string; family: 4 | 6 },
  run: (names: string[]) => Promise<T>,
): Promise<T> {
  const names: string[] = [];
  const previousLookup = dns.lookup;
  const previousPromises = dns.promises.lookup;
  const servers = dns.getServers();
  globalThis.fetch = nativeFetch;
  dns.lookup = ((hostname: string, options: unknown, callback?: unknown) => {
    names.push(String(hostname));
    let opts: { all?: boolean } = {};
    let done = callback as ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) | undefined;
    if (typeof options === "function") done = options as typeof done;
    else if (typeof options === "object" && options) opts = options as { all?: boolean };
    if (!done) return;
    if (opts.all) done(null, [{ address: sink.address, family: sink.family }]);
    else done(null, sink.address, sink.family);
  }) as typeof dns.lookup;
  dns.promises.lookup = (async (hostname: string, options?: unknown) => {
    names.push(String(hostname));
    const all = typeof options === "object" && options !== null && "all" in options && (options as { all?: boolean }).all === true;
    if (all) return [{ address: sink.address, family: sink.family }];
    return { address: sink.address, family: sink.family };
  }) as typeof dns.promises.lookup;
  dns.setServers(["127.0.0.1"]);
  try {
    return await run(names);
  } finally {
    dns.lookup = previousLookup;
    dns.promises.lookup = previousPromises;
    dns.setServers(servers);
  }
}

function ensureLocal(address: string, prefix: number, added: string[]): void {
  const show = runIp(["addr", "show", "dev", "lo"]);
  const cidr = `${address}/${prefix}`;
  if (show.stdout.includes(address)) return;
  const add = runIp(["addr", "add", cidr, "dev", "lo"]);
  if (add.status !== 0) throw new Error(add.stderr || add.stdout || `could not add ${cidr}`);
  added.push(cidr);
}

function assertRoutedLocal(address: string): void {
  const route = runIp(["route", "get", address]);
  if (route.status !== 0 || !route.stdout.includes("dev lo")) {
    throw new Error(`${address} is not routed to lo: ${route.stdout} ${route.stderr}`);
  }
}

function runIp(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const direct = spawnSync("ip", args, { encoding: "utf8" });
  if (direct.status === 0) return { status: 0, stdout: direct.stdout ?? "", stderr: direct.stderr ?? "" };
  const sudo = spawnSync("sudo", ["-n", "ip", ...args], { encoding: "utf8" });
  if (sudo.status === 0) return { status: 0, stdout: sudo.stdout ?? "", stderr: sudo.stderr ?? "" };
  return {
    status: sudo.status ?? direct.status,
    stdout: sudo.stdout || direct.stdout || "",
    stderr: `${direct.stderr ?? ""}\n${sudo.stderr ?? ""}`,
  };
}
