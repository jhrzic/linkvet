import { CheckError } from "../errors.js";
import { fetchCachedJson, fetchLimited, parseJson } from "../http.js";
import { findImpersonation, findTyposquat, findVowelFreeToken, POPULAR_NPM, POPULAR_PYPI, typosquatWeight } from "../popular.js";
import { ageDays, asArray, asRecord, asString, networkScriptReason, redact } from "../text.js";
const INSTALL_KEYS = ["install", "preinstall", "postinstall"];
export async function inspectNpm(specName, version, deps) {
    const name = specName.toLowerCase();
    const encoded = name.replace("/", "%2f");
    const url = `https://registry.npmjs.org/${encoded}`;
    const page = `https://www.npmjs.com/package/${name}`;
    let response;
    try {
        response = await fetchCachedJson(url, deps, {
            headers: { accept: "application/vnd.npm.install-v1+json, application/json" },
            maxBytes: 1_500_000,
        });
    }
    catch (err) {
        throw new CheckError(`npm registry request failed for ${name}: ${err instanceof Error ? err.message : String(err)}`, 4, "upstream");
    }
    if (response.status === 404)
        return notFound("npm", name, page);
    if (response.status !== 200) {
        throw new CheckError(`npm registry returned HTTP ${response.status} for ${name}.`, 4, "upstream");
    }
    let json = tryParse(response.text);
    if (!json)
        json = await recoverPackument(encoded, deps);
    if (!json)
        throw new CheckError(`npm registry returned an unexpected payload for ${name}.`, 4, "upstream");
    let versions = asRecord(json.versions);
    const versionCount = versions ? Object.keys(versions).length : 0;
    const resolvedVersion = version ?? asString(asRecord(json["dist-tags"])?.latest);
    let chosen = (resolvedVersion && asRecord(versions?.[resolvedVersion])) || null;
    if (resolvedVersion && !chosen) {
        chosen = await fetchNpmVersion(encoded, resolvedVersion, deps);
        if (!chosen) {
            const fresh = await fetchLimited(url, deps, {
                headers: { accept: "application/vnd.npm.install-v1+json, application/json" },
                maxBytes: 1_500_000,
            });
            if (fresh.status === 200) {
                const refreshed = tryParse(fresh.text);
                if (refreshed) {
                    json = refreshed;
                    versions = asRecord(json.versions);
                    chosen = asRecord(versions?.[resolvedVersion]) ?? await fetchNpmVersion(encoded, resolvedVersion, deps);
                }
            }
        }
    }
    const latest = resolvedVersion;
    if (chosen && !asRecord(chosen.scripts) && !asRecord(json.time) && resolvedVersion) {
        const versionDoc = await fetchNpmVersion(encoded, resolvedVersion, deps);
        if (versionDoc) {
            chosen = { ...chosen, ...versionDoc };
            if (!asString(json.readme) && asString(versionDoc.readme))
                json.readme = versionDoc.readme;
            if (!asString(json.description) && asString(versionDoc.description))
                json.description = versionDoc.description;
        }
    }
    const newest = [asString(asRecord(json["dist-tags"])?.latest)];
    if (!asString(asRecord(json.time)?.created)) {
        const full = await fetchNpmDocument(url, deps);
        // The short document can be an older cached copy, so a takedown may show only here.
        newest.push(asString(asRecord(full?.["dist-tags"])?.latest));
        const fullTime = asRecord(full?.time);
        if (asString(fullTime?.created))
            json.time = fullTime;
        if (json.maintainers === undefined || (asArray(json.maintainers).length === 0 && asArray(full?.maintainers).length > 0)) {
            if (full && full.maintainers !== undefined)
                json.maintainers = asArray(full.maintainers);
        }
    }
    // Abbreviated metadata has no maintainer list, and very large packages exceed even the full-document cap.
    if (asArray(json.maintainers).length === 0 && asArray(chosen?.maintainers).length > 0)
        json.maintainers = chosen?.maintainers;
    if (asArray(json.maintainers).length === 0 && resolvedVersion && !asString(asRecord(json.time)?.created)) {
        const versionDoc = await fetchNpmVersion(encoded, resolvedVersion, deps);
        if (asArray(versionDoc?.maintainers).length > 0)
            json.maintainers = versionDoc?.maintainers;
    }
    const time = asRecord(json.time);
    const modified = asString(json.modified);
    const created = asString(time?.created) ?? (versionCount > 0 && versionCount <= 3 ? modified : undefined);
    const age = ageDays(created, deps.now());
    const scripts = asRecord(chosen?.scripts);
    const description = asString(chosen?.description) ?? asString(json.description) ?? "";
    const readme = asString(json.readme) ?? "";
    const maintainers = asArray(json.maintainers);
    const deprecated = asString(chosen?.deprecated);
    const typosquat = findTyposquat(name, POPULAR_NPM);
    const evidence = [];
    const notes = [];
    let hasInstallScript = false;
    let suspicious = false;
    const scriptLines = [];
    for (const hookName of INSTALL_KEYS) {
        const script = asString(scripts?.[hookName]);
        if (!script)
            continue;
        hasInstallScript = true;
        scriptLines.push(`${hookName}: ${script}`);
        const reason = networkScriptReason(script);
        if (!reason)
            continue;
        suspicious = true;
        evidence.push({
            id: "install-script.network",
            level: "risk",
            title: "Install script contacts the network or a shell",
            detail: `${name}@${latest ?? "latest"} ${hookName} ${reason}: ${redact(script).slice(0, 160)}`,
            url: page,
            weight: 60,
            source: "builtin",
        });
    }
    // The newest version says whether npm took the name down, also when an older one was asked for.
    const placeholder = [latest, ...newest].find((entry) => entry?.includes("-security"));
    if (typosquat) {
        evidence.push({
            id: "package.typosquat",
            level: "risk",
            title: "Package name is very close to a popular package",
            detail: `“${name}” is edit distance ${typosquat.distance} from “${typosquat.popular}”. Confirm the name before installing.`,
            url: page,
            weight: typosquatWeight(typosquat.distance, age, versionCount, { takenDown: placeholder !== undefined, fiveYearRule: true }),
            source: "builtin",
        });
    }
    pushNameSignals(evidence, "npm", name, page);
    const modifiedAge = ageDays(modified, deps.now());
    if (hasInstallScript && versionCount > 0 && versionCount <= 4 && modifiedAge !== undefined && modifiedAge < 21 && (age === undefined || age >= 7)) {
        evidence.push({
            id: "package.fresh-install-script",
            level: "risk",
            title: "Small package was modified recently and runs install code",
            detail: `${name} has ${versionCount} published version(s), was last modified ${modifiedAge} day(s) ago, and runs code during install.`,
            url: page,
            weight: 30,
            source: "builtin",
        });
    }
    if (placeholder) {
        evidence.push({
            id: "package.security-holding",
            level: "risk",
            title: "npm replaced this package with a security placeholder",
            detail: `${name}@${placeholder} is a security holding version. npm uses that version when a name was taken down, usually after a malware report.`,
            url: page,
            weight: 25,
            source: "builtin",
        });
    }
    if (deprecated) {
        evidence.push({
            id: "package.deprecated",
            level: "info",
            title: "Package is deprecated",
            detail: deprecated.slice(0, 240),
            url: page,
            source: "builtin",
        });
    }
    evidence.unshift({
        id: "npm.overview",
        level: "info",
        title: "npm package",
        detail: `${name}@${latest ?? "unknown"} was first published ${created ?? "at an unknown time"}${age !== undefined ? ` (${age} days ago)` : ""}. Maintainers: ${maintainers.length}.`,
        url: page,
        source: "builtin",
    });
    if (version && latest !== version && !asRecord(versions?.[version])) {
        notes.push(`Version ${version} was not in the registry metadata. Checked ${latest ?? "the latest"} instead.`);
    }
    const facts = {
        hasInstallScript,
        hasSuspiciousInstallScript: suspicious,
        maintainerCount: maintainers.length,
        typosquat: Boolean(typosquat),
    };
    if (age !== undefined)
        facts.ageDays = age;
    if (typosquat)
        facts.typosquatDistance = typosquat.distance;
    return {
        target: { kind: "npm", label: name, url: page },
        evidence,
        notes,
        limitations: [
            "npm check uses registry metadata (scripts, readme, maintainers, publish time). The tarball is not downloaded or executed.",
        ],
        context: {
            kind: "npm",
            facts,
            primaryUrl: page,
            texts: {
                readme: readme.slice(0, 100_000),
                description,
                packageScripts: scriptLines.join("\n"),
            },
        },
    };
}
function tryParse(text) {
    try {
        return asRecord(parseJson(text));
    }
    catch {
        return null;
    }
}
async function fetchNpmDocument(url, deps) {
    try {
        const response = await fetchCachedJson(url, deps, {
            headers: { accept: "application/json" },
            maxBytes: 10_000_000,
        });
        if (response.status !== 200)
            return null;
        return tryParse(response.text);
    }
    catch {
        return null;
    }
}
async function fetchNpmVersion(encoded, version, deps) {
    try {
        const response = await fetchCachedJson(`https://registry.npmjs.org/${encoded}/${encodeURIComponent(version)}`, deps, {
            headers: { accept: "application/json" },
        });
        if (response.status !== 200)
            return null;
        return tryParse(response.text);
    }
    catch {
        return null;
    }
}
async function recoverPackument(encoded, deps) {
    try {
        const tags = await fetchCachedJson(`https://registry.npmjs.org/-/package/${encoded}/dist-tags`, deps, {
            headers: { accept: "application/json" },
        });
        if (tags.status !== 200)
            return null;
        const tagJson = tryParse(tags.text);
        const latest = asString(tagJson?.latest);
        if (!tagJson || !latest)
            return null;
        const versionDoc = await fetchNpmVersion(encoded, latest, deps);
        return {
            "dist-tags": tagJson,
            versions: versionDoc ? { [latest]: versionDoc } : {},
            readme: asString(versionDoc?.readme) ?? "",
            description: asString(versionDoc?.description) ?? "",
            maintainers: asArray(versionDoc?.maintainers),
        };
    }
    catch {
        return null;
    }
}
export function pushNameSignals(evidence, kind, name, url) {
    const popular = kind === "npm" ? POPULAR_NPM : POPULAR_PYPI;
    const impersonation = findImpersonation(name, popular);
    if (impersonation) {
        evidence.push({
            id: "package.impersonation",
            level: "risk",
            title: "Package name borrows a popular package's name",
            detail: `“${name}” uses the ${impersonation.popular} name. That pattern is common in copycat packages.`,
            url,
            weight: 40,
            source: "builtin",
        });
    }
    const vowelFree = findVowelFreeToken(name);
    if (vowelFree) {
        evidence.push({
            id: "package.vowel-free-name",
            level: "risk",
            title: "Package name has a vowel-free token",
            detail: `“${vowelFree}” has no vowels. Random strings like that show up often in malicious package names.`,
            url,
            weight: 30,
            source: "builtin",
        });
    }
}
export function notFound(kind, name, url) {
    const hit = findTyposquat(name, kind === "npm" ? POPULAR_NPM : POPULAR_PYPI);
    const evidence = [
        {
            id: "package.not-found",
            level: "risk",
            title: "Package was not found",
            detail: `No ${kind === "npm" ? "npm" : "PyPI"} project named “${name}” was found. A missing name is not safe to install; it may be a typo or a name that was removed.`,
            url,
            weight: 25,
            source: "builtin",
        },
    ];
    if (hit) {
        evidence.push({
            id: "package.typosquat",
            level: "risk",
            title: "Package name is very close to a popular package",
            detail: `“${name}” is edit distance ${hit.distance} from “${hit.popular}”, and the registry has no project by that name.`,
            url,
            weight: typosquatWeight(hit.distance, undefined, 0),
            source: "builtin",
        });
    }
    pushNameSignals(evidence, kind, name, url);
    const facts = { found: false, typosquat: Boolean(hit) };
    if (hit)
        facts.typosquatDistance = hit.distance;
    return {
        target: { kind, label: name, url },
        evidence,
        notes: [],
        limitations: [],
        context: { kind, facts, primaryUrl: url, texts: {} },
    };
}
