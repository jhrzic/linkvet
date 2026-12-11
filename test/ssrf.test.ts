import { describe, expect, it } from "vitest";

import { checkLink } from "../src/engine.js";
import { CheckError } from "../src/errors.js";
import { HostLookupError, isPrivateAddress, NonPublicAddressError } from "../src/ssrf.js";
import { testDeps, toUrl } from "./helpers.js";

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

describe("auxiliary non-public refusals stay in the report", () => {
  it("still checks the page when the RDAP lookup is refused", async () => {
    const fetched: string[] = [];
    const report = await checkLink("https://example.com/docs", testDeps({
      fetch: async (input) => {
        const url = toUrl(input);
        fetched.push(url.hostname);
        if (url.hostname === "rdap.org") throw new NonPublicAddressError("rdap.example", ["127.0.0.1"]);
        return html("<h1>Example Domain</h1><p>This domain is for use in documentation.</p>");
      },
    }));
    expect(fetched).toContain("example.com");
    expect(report.notes.join(" ")).toMatch(/RDAP lookup for example.com was refused: rdap.example resolves to a non-public address \(127\.0\.0\.1\)/);
    expect(report.signals.map((signal) => signal.id)).not.toContain("url.private-host");
    expect(report.verdict).toBe("legit");
  });

  it("reports a non-public RDAP refusal when the error is wrapped", async () => {
    const report = await checkLink("https://example.com/docs", testDeps({
      fetch: async (input) => {
        const url = toUrl(input);
        if (url.hostname === "rdap.org") {
          throw new Error("connect failed", { cause: new NonPublicAddressError("rdap.example", ["10.0.0.1"]) });
        }
        return html("<h1>Example Domain</h1><p>This domain is for use in documentation.</p>");
      },
    }));
    expect(report.notes.join(" ")).toMatch(/RDAP lookup for example.com was refused: rdap.example resolves to a non-public address \(10\.0\.0\.1\)/);
    expect(report.verdict).toBe("legit");
  });

  it("returns a social report when oEmbed is refused", async () => {
    const report = await checkLink("https://www.youtube.com/watch?v=abcdefghijk", testDeps({
      fetch: async () => {
        throw new NonPublicAddressError("www.youtube.com", ["127.0.0.1"]);
      },
    }));
    expect(report.target.kind).toBe("social");
    expect(report.notes.join(" ")).toMatch(/YouTube oEmbed was refused: www.youtube.com resolves to a non-public address \(127\.0\.0\.1\)/);
    expect(report.limitations.join(" ")).toMatch(/oEmbed/);
    const refusal = report.signals.find((signal) => signal.id === "url.private-host");
    expect(refusal?.weight).toBe(20);
    expect(report.verdict).toBe("legit");
    expect(report.risk).toBe(20);
  });

  it("still fails the social check when oEmbed cannot resolve the host", async () => {
    await expect(checkLink("https://www.youtube.com/watch?v=abcdefghijk", testDeps({
      fetch: async () => {
        throw new HostLookupError("www.youtube.com", new Error("dns timeout"));
      },
    }))).rejects.toMatchObject({ name: "HostLookupError" });
  });
});

function literalUrl(address: string): string {
  return address.includes(":") ? `http://[${address}]/` : `http://${address}/`;
}

function html(body: string): Response {
  return new Response(`<html><body>${body}</body></html>`, { headers: { "content-type": "text/html" } });
}
