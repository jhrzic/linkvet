import { PRODUCT_NAME } from "../brand.js";
import type { Deps } from "../deps.js";
import { detectLookalike, isOfficialHost, isPunycode, sharedHostSuffix } from "../brands.js";
import { fragment, type CoverageFragment, type PayloadInspection, type SkippedCheck } from "../coverage.js";
import { fetchCachedJson, fetchLimited } from "../http.js";
import { publicHostStatus } from "../ssrf.js";
import { ageDays, asArray, asRecord, asString, htmlToText, looksBinary } from "../text.js";
import type { CheckPartial, EvidenceItem, Scalar } from "../types.js";

const MULTI_TLDS = ["co.uk", "org.uk", "ac.uk", "com.au", "net.au", "co.jp", "com.br", "com.mx", "co.nz", "co.za", "com.sg", "co.in", "com.tr", "co.kr"];

export async function inspectUrl(rawUrl: string, deps: Deps): Promise<CheckPartial> {
  const url = new URL(rawUrl);
  const notes: string[] = [];
  const evidence: EvidenceItem[] = [];
  const facts: Record<string, Scalar> = {};
  const limitations = [
    "URL scan fetches the page and public registration data. It does not run JavaScript from the page.",
  ];
  const attempted = ["url.static"];
  const completed = ["url.static"];
  const skipped: SkippedCheck[] = [];

  if (isIpHost(url.hostname)) {
    evidence.push({
      id: "url.raw-ip",
      level: "risk",
      title: "Link points at a raw IP address",
      detail: `${url.hostname} is an IP address rather than a domain name.`,
      url: url.toString(),
      weight: 25,
      source: "builtin",
    });
  }

  const lookalike = detectLookalike(url.hostname);
  if (lookalike) {
    evidence.push({
      id: "url.lookalike",
      level: "risk",
      title: `Host looks like ${lookalike.brand}`,
      detail: lookalike.detail,
      url: url.toString(),
      weight: lookalike.weight,
      source: "builtin",
    });
  } else if (isPunycode(url.hostname)) {
    evidence.push({
      id: "url.punycode",
      level: "risk",
      title: "Internationalized domain name",
      detail: `${url.hostname} uses punycode. Confirm the characters are the ones you expect.`,
      url: url.toString(),
      weight: 15,
      source: "builtin",
    });
  }

  const shared = sharedHostSuffix(url.hostname);
  if (shared) {
    limitations.push(`Hostname is on shared infrastructure (${shared}). A low score does not mean this specific page is safe.`);
  }

  const registrable = registrableDomain(url.hostname);
  if (!isIpHost(url.hostname)) {
    attempted.push("url.rdap");
    const rdap = await addDomainAge(registrable, url, deps, evidence, facts, notes);
    if (rdap.ok) completed.push("url.rdap");
    else skipped.push({ id: "url.rdap", reason: rdap.reason, required: true });
  }

  attempted.push("url.dns");
  const hostStatus = await publicHostStatus(url.hostname, deps.resolveHost);
  if (!hostStatus.ok && hostStatus.privateHost) {
    completed.push("url.dns");
    const direct = isDirectPrivateName(url.hostname);
    evidence.push({
      id: "url.private-host",
      level: "risk",
      title: "Refusing to fetch a non-public host",
      detail: `${hostStatus.reason}. ${PRODUCT_NAME} will not request private, loopback, or link-local addresses.`,
      url: url.toString(),
      weight: direct ? 90 : 20,
      source: "builtin",
    });
    attempted.push("url.fetch");
    skipped.push({ id: "url.fetch", reason: "Refused to fetch a non-public host.", required: true });
    return finish(url, evidence, notes, limitations, facts, "", attempted, completed, skipped, "NONE");
  }
  if (!hostStatus.ok) {
    notes.push(hostStatus.reason);
    skipped.push({ id: "url.dns", reason: hostStatus.reason, required: true });
    attempted.push("url.fetch");
    skipped.push({ id: "url.fetch", reason: "Page was not fetched because the host did not resolve to a public address.", required: true });
    if (url.protocol === "https:") {
      attempted.push("url.tls");
      skipped.push({ id: "url.tls", reason: "TLS was not inspected because the host did not resolve to a public address.", required: true });
    }
    return finish(url, evidence, notes, limitations, facts, "", attempted, completed, skipped, "NONE");
  }
  completed.push("url.dns");

  let finalUrl = url.toString();
  let body = "";
  let redirectCount = 0;
  let payload: PayloadInspection = "NONE";
  attempted.push("url.fetch");
  try {
    const fetched = await follow(url.toString(), deps, [url.toString()]);
    finalUrl = fetched.finalUrl;
    body = fetched.body;
    redirectCount = fetched.hops.length - 1;
    notes.push(...fetched.notes);
    completed.push("url.fetch");
    if (fetched.blocked) {
      evidence.push({
        id: "url.private-host",
        level: "risk",
        title: "Redirect target is not public",
        detail: fetched.blocked,
        url: finalUrl,
        weight: 90,
        source: "builtin",
      });
      attempted.push("url.body");
      skipped.push({ id: "url.body", reason: "Redirect target is not public, so the page body was not read.", required: true });
    } else if (body.length > 0 && fetched.truncated) {
      payload = "PARTIAL";
      attempted.push("url.body");
      skipped.push({ id: "url.body", reason: "The response was longer than the fetch cap, so only the first part of the page was read.", required: true });
    } else if (body.length > 0) {
      payload = "INSPECTED";
    } else {
      const reason = fetched.status >= 400
        ? `Final response was HTTP ${fetched.status} and had no readable page text.`
        : "The response had no readable page text.";
      attempted.push("url.body");
      skipped.push({ id: "url.body", reason, required: true });
    }
    facts.redirectCount = redirectCount;
    facts.https = new URL(finalUrl).protocol === "https:";
    const finalHost = new URL(finalUrl).hostname;
    const startHost = registrableDomain(url.hostname);
    const endHost = registrableDomain(finalHost);
    const officialHop = isOfficialHost(url.hostname) || isOfficialHost(finalHost);
    if (startHost !== endHost && !officialHop) {
      evidence.push({
        id: "url.cross-domain-redirect",
        level: "risk",
        title: "Redirects to a different site",
        detail: `${startHost} redirects to ${endHost}.`,
        url: finalUrl,
        weight: 15,
        source: "builtin",
      });
    }
    if (new URL(finalUrl).protocol === "https:" && !fetched.blocked) {
      attempted.push("url.tls");
      const tls = await addTls(new URL(finalUrl).hostname, deps, evidence, facts, notes);
      if (tls.ok) completed.push("url.tls");
      else skipped.push({ id: "url.tls", reason: tls.reason, required: true });
    }
    if (fetched.status >= 400) notes.push(`Final response was HTTP ${fetched.status}.`);
  } catch (err) {
    const reason = `Page fetch failed: ${err instanceof Error ? err.message : String(err)}`;
    notes.push(reason);
    skipped.push({ id: "url.fetch", reason, required: true });
    if (url.protocol === "https:") {
      attempted.push("url.tls");
      skipped.push({ id: "url.tls", reason: "TLS was not inspected because the page fetch failed.", required: true });
    }
  }

  const pageText = htmlToText(body).slice(0, 100_000);
  return finish(new URL(finalUrl), evidence, notes, limitations, facts, pageText, attempted, completed, skipped, payload, url.toString());
}

function finish(
  url: URL,
  evidence: EvidenceItem[],
  notes: string[],
  limitations: string[],
  facts: Record<string, Scalar>,
  pageText: string,
  attempted: string[],
  completed: string[],
  skipped: SkippedCheck[],
  payloadInspection: PayloadInspection,
  original?: string,
): CheckPartial {
  const coverage: CoverageFragment = fragment({
    attempted,
    completed,
    skipped,
    payloadInspection,
  });
  return {
    target: { kind: "url", label: url.hostname, url: url.toString() },
    evidence,
    notes,
    limitations,
    coverage,
    context: {
      kind: "url",
      facts,
      primaryUrl: url.toString(),
      texts: {
        pageText,
        description: original && original !== url.toString() ? `original: ${original}` : "",
      },
    },
  };
}

type StepResult = { ok: true } | { ok: false; reason: string };

async function addDomainAge(
  registrable: string,
  url: URL,
  deps: Deps,
  evidence: EvidenceItem[],
  facts: Record<string, Scalar>,
  notes: string[],
): Promise<StepResult> {
  try {
    const response = await fetchCachedJson(`https://rdap.org/domain/${encodeURIComponent(registrable)}`, deps, {
      headers: { accept: "application/rdap+json, application/json" },
      redirect: "follow",
    });
    if (response.status === 404) {
      evidence.push({
        id: "url.unregistered-domain",
        level: "risk",
        title: "Domain is not registered",
        detail: `RDAP has no registration for ${registrable}.`,
        url: url.toString(),
        weight: 25,
        source: "builtin",
      });
      return { ok: true };
    }
    if (response.status !== 200) {
      const reason = `RDAP lookup for ${registrable} returned HTTP ${response.status}. Domain age is unknown.`;
      notes.push(reason);
      return { ok: false, reason };
    }
    const json = asRecord(JSON.parse(response.text) as unknown);
    const events = asArray(json?.events).map((event) => asRecord(event));
    const registration = events.find((event) => asString(event?.eventAction) === "registration");
    const when = asString(registration?.eventDate);
    const days = ageDays(when, deps.now());
    if (days === undefined || !when) {
      const reason = `RDAP had no registration date for ${registrable}.`;
      notes.push(reason);
      return { ok: false, reason };
    }
    facts.domainAgeDays = days;
    if (days < 7) {
      evidence.push(domainEvidence(registrable, when, days, 35, url.toString()));
    } else if (days < 30) {
      evidence.push(domainEvidence(registrable, when, days, 20, url.toString()));
    } else {
      evidence.push({
        id: "url.domain-age",
        level: "info",
        title: "Domain age",
        detail: `${registrable} was registered on ${when.slice(0, 10)} (${days} days ago).`,
        url: `https://rdap.org/domain/${encodeURIComponent(registrable)}`,
        source: "builtin",
      });
    }
    return { ok: true };
  } catch (err) {
    const reason = `RDAP lookup failed for ${registrable}: ${err instanceof Error ? err.message : String(err)}`;
    notes.push(reason);
    return { ok: false, reason };
  }
}

function domainEvidence(registrable: string, when: string, days: number, weight: number, url: string): EvidenceItem {
  return {
    id: "url.young-domain",
    level: "risk",
    title: "Domain was registered recently",
    detail: `${registrable} was registered on ${when.slice(0, 10)} (${days} days ago).`,
    url,
    weight,
    source: "builtin",
  };
}

async function addTls(
  hostname: string,
  deps: Deps,
  evidence: EvidenceItem[],
  facts: Record<string, Scalar>,
  notes: string[],
): Promise<StepResult> {
  const inspection = await deps.inspectTls(hostname);
  if (inspection.connectError) {
    const reason = `TLS connection to ${hostname} failed: ${inspection.authorizationError ?? "unknown error"}.`;
    notes.push(reason);
    return { ok: false, reason };
  }
  if (!inspection.authorized) {
    evidence.push({
      id: "url.tls-invalid",
      level: "risk",
      title: "TLS certificate is not valid",
      detail: `${hostname} presented a certificate that did not verify${inspection.authorizationError ? ` (${inspection.authorizationError})` : ""}.`,
      url: `https://${hostname}`,
      weight: 40,
      source: "builtin",
    });
    facts.tlsValid = false;
    return { ok: true };
  }
  facts.tlsValid = true;
  const certAge = ageDays(inspection.validFrom, deps.now());
  if (certAge !== undefined) facts.certAgeDays = certAge;
  const domainAge = typeof facts.domainAgeDays === "number" ? facts.domainAgeDays : undefined;
  if (certAge !== undefined && certAge < 7 && domainAge !== undefined && domainAge < 30) {
    evidence.push({
      id: "url.fresh-certificate",
      level: "risk",
      title: "New certificate on a new domain",
      detail: `The certificate for ${hostname} was issued ${certAge} day(s) ago and the domain is ${domainAge} days old.`,
      url: `https://${hostname}`,
      weight: 15,
      source: "builtin",
    });
  }
  evidence.push({
    id: "url.tls",
    level: "info",
    title: "TLS certificate",
    detail: `Certificate for ${hostname} verified${inspection.issuer ? ` (issuer ${inspection.issuer})` : ""}${inspection.validTo ? `, expires ${inspection.validTo}` : ""}.`,
    url: `https://${hostname}`,
    source: "builtin",
  });
  return { ok: true };
}

interface FollowResult {
  finalUrl: string;
  status: number;
  body: string;
  hops: string[];
  notes: string[];
  blocked?: string;
  truncated?: boolean;
}

async function follow(url: string, deps: Deps, hops: string[]): Promise<FollowResult> {
  const current = new URL(url);
  const status = await publicHostStatus(current.hostname, deps.resolveHost);
  if (!status.ok) {
    return { finalUrl: url, status: 0, body: "", hops, notes: [], blocked: status.reason };
  }
  const response = await fetchLimited(url, deps, { redirect: "manual" });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    if (!location) return { finalUrl: url, status: response.status, body: "", hops, notes: ["Redirect had no Location header."] };
    const next = new URL(location, url).toString();
    if (hops.includes(next) || hops.length >= 6) {
      return { finalUrl: url, status: response.status, body: "", hops, notes: ["Stopped following redirects after a loop or the hop limit."] };
    }
    return follow(next, deps, [...hops, next]);
  }
  let body = "";
  const type = response.headers.get("content-type") ?? "";
  if (response.status < 400 && !looksBinary(response.bytes) && (/text|json|xml|javascript|svg/i.test(type) || type === "")) {
    body = response.text;
  }
  const meta = body.match(/http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"';]+)/i)?.[1];
  if (meta && hops.length < 6) {
    const next = new URL(meta, url).toString();
    if (!hops.includes(next)) return follow(next, deps, [...hops, next]);
  }
  return { finalUrl: url, status: response.status, body, hops, notes: [], truncated: response.truncated };
}

function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (isIpHost(host)) return host;
  const multi = MULTI_TLDS.find((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  if (multi && host !== multi) {
    const left = host.slice(0, host.length - multi.length - 1).split(".").pop();
    return `${left}.${multi}`;
  }
  const parts = host.split(".");
  return parts.length < 2 ? host : parts.slice(-2).join(".");
}

function isIpHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

function isDirectPrivateName(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "metadata.google.internal" || host === "metadata.internal") return true;
  return isIpHost(host);
}
