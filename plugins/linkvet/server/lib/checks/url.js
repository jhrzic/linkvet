import { PRODUCT_NAME } from "../brand.js";
import { detectLookalike, isOfficialHost, isPunycode, sharedHostSuffix } from "../brands.js";
import { CheckError } from "../errors.js";
import { fetchCachedJson, fetchLimited } from "../http.js";
import { classifyConnectError, publicHostStatus } from "../ssrf.js";
import { ageDays, asArray, asRecord, asString, htmlToText, looksBinary } from "../text.js";
const MULTI_TLDS = ["co.uk", "org.uk", "ac.uk", "com.au", "net.au", "co.jp", "com.br", "com.mx", "co.nz", "co.za", "com.sg", "co.in", "com.tr", "co.kr"];
export async function inspectUrl(rawUrl, deps) {
    const url = new URL(rawUrl);
    const notes = [];
    const evidence = [];
    const facts = {};
    const limitations = [
        "URL scan fetches the page and public registration data. It does not run JavaScript from the page.",
    ];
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
    }
    else if (isPunycode(url.hostname)) {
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
    const hostStatus = await publicHostStatus(url.hostname, deps.resolveHost);
    if (!hostStatus.ok && hostStatus.privateHost) {
        const direct = isDirectPrivateName(url.hostname);
        evidence.push({
            id: "url.private-host",
            level: "risk",
            title: "Refusing to fetch a non-public host",
            detail: `${hostStatus.reason}. ${PRODUCT_NAME} will not request a non-public address.`,
            url: url.toString(),
            weight: direct ? 90 : 20,
            source: "builtin",
        });
        return partial(url, evidence, notes, limitations, facts, "");
    }
    if (!hostStatus.ok)
        throw new CheckError(hostStatus.reason, 4, "lookup");
    if (!isIpHost(url.hostname)) {
        await addDomainAge(registrable, url, deps, evidence, facts, notes);
    }
    let finalUrl = url.toString();
    let body = "";
    let redirectCount = 0;
    try {
        const fetched = await follow(url.toString(), deps, [url.toString()]);
        finalUrl = fetched.finalUrl;
        body = fetched.body;
        redirectCount = fetched.hops.length - 1;
        notes.push(...fetched.notes);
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
            await addTls(new URL(finalUrl).hostname, deps, evidence, facts, notes);
        }
        if (fetched.status >= 400)
            notes.push(`Final response was HTTP ${fetched.status}.`);
    }
    catch (err) {
        if (err instanceof CheckError)
            throw err;
        const failure = classifyConnectError(err);
        if (failure.kind === "lookup")
            throw new CheckError(failure.message, 4, "lookup");
        if (failure.kind === "non-public") {
            evidence.push({
                id: "url.private-host",
                level: "risk",
                title: "Refusing to fetch a non-public host",
                detail: failure.message,
                url: finalUrl,
                weight: 90,
                source: "builtin",
            });
            return partial(new URL(finalUrl), evidence, notes, limitations, facts, "");
        }
        notes.push(`Page fetch failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const pageText = htmlToText(body).slice(0, 100_000);
    return partial(new URL(finalUrl), evidence, notes, limitations, facts, pageText, url.toString());
}
function partial(url, evidence, notes, limitations, facts, pageText, original) {
    return {
        target: { kind: "url", label: url.hostname, url: url.toString() },
        evidence,
        notes,
        limitations,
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
async function addDomainAge(registrable, url, deps, evidence, facts, notes) {
    try {
        const response = await fetchCachedJson(`https://rdap.org/domain/${encodeURIComponent(registrable)}`, deps, {
            headers: { accept: "application/rdap+json, application/json" },
            redirect: "follow",
        });
        // rdap.org also answers 404 for endings it has no registry server for (.sh, .io, .me). That says nothing about the domain.
        if (response.status === 404 && response.text.includes("No RDAP service")) {
            notes.push(`No RDAP service for ${registrable}. Domain age is unknown.`);
            return;
        }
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
            return;
        }
        if (response.status !== 200) {
            notes.push(`RDAP lookup for ${registrable} returned HTTP ${response.status}. Domain age is unknown.`);
            return;
        }
        const json = asRecord(JSON.parse(response.text));
        const events = asArray(json?.events).map((event) => asRecord(event));
        const registration = events.find((event) => asString(event?.eventAction) === "registration");
        const when = asString(registration?.eventDate);
        const days = ageDays(when, deps.now());
        if (days === undefined || !when) {
            notes.push(`RDAP had no registration date for ${registrable}.`);
            return;
        }
        facts.domainAgeDays = days;
        if (days < 7) {
            evidence.push(domainEvidence(registrable, when, days, 35, url.toString()));
        }
        else if (days < 30) {
            evidence.push(domainEvidence(registrable, when, days, 20, url.toString()));
        }
        else {
            evidence.push({
                id: "url.domain-age",
                level: "info",
                title: "Domain age",
                detail: `${registrable} was registered on ${when.slice(0, 10)} (${days} days ago).`,
                url: `https://rdap.org/domain/${encodeURIComponent(registrable)}`,
                source: "builtin",
            });
        }
    }
    catch (err) {
        if (classifyConnectError(err).kind === "non-public")
            throw err;
        notes.push(`RDAP lookup failed for ${registrable}: ${err instanceof Error ? err.message : String(err)}`);
    }
}
function domainEvidence(registrable, when, days, weight, url) {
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
async function addTls(hostname, deps, evidence, facts, notes) {
    const inspection = await deps.inspectTls(hostname);
    if (inspection.connectError) {
        notes.push(`TLS connection to ${hostname} failed: ${inspection.authorizationError ?? "unknown error"}.`);
        return;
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
        return;
    }
    facts.tlsValid = true;
    const certAge = ageDays(inspection.validFrom, deps.now());
    if (certAge !== undefined)
        facts.certAgeDays = certAge;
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
}
async function follow(url, deps, hops) {
    const current = new URL(url);
    const status = await publicHostStatus(current.hostname, deps.resolveHost);
    if (!status.ok) {
        if (!status.privateHost)
            throw new CheckError(status.reason, 4, "lookup");
        return { finalUrl: url, status: 0, body: "", hops, notes: [], blocked: status.reason };
    }
    let response;
    try {
        response = await fetchLimited(url, deps, { redirect: "manual" });
    }
    catch (err) {
        const failure = classifyConnectError(err);
        if (failure.kind === "non-public") {
            return { finalUrl: url, status: 0, body: "", hops, notes: [], blocked: failure.message };
        }
        if (failure.kind === "lookup")
            throw new CheckError(failure.message, 4, "lookup");
        throw err;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location)
            return { finalUrl: url, status: response.status, body: "", hops, notes: ["Redirect had no Location header."] };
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
        if (!hops.includes(next))
            return follow(next, deps, [...hops, next]);
    }
    return { finalUrl: url, status: response.status, body, hops, notes: [] };
}
function registrableDomain(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
    if (isIpHost(host))
        return host;
    const multi = MULTI_TLDS.find((suffix) => host === suffix || host.endsWith(`.${suffix}`));
    if (multi && host !== multi) {
        const left = host.slice(0, host.length - multi.length - 1).split(".").pop();
        return `${left}.${multi}`;
    }
    const parts = host.split(".");
    return parts.length < 2 ? host : parts.slice(-2).join(".");
}
function isIpHost(hostname) {
    const host = hostname.replace(/^\[|\]$/g, "");
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}
function isDirectPrivateName(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local"))
        return true;
    if (host === "metadata.google.internal" || host === "metadata.internal")
        return true;
    return isIpHost(host);
}
