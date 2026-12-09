import { CheckError } from "../errors.js";
import { fetchCachedJson, parseJson } from "../http.js";
import { notFound, pushNameSignals } from "./npm.js";
import { findTyposquat, POPULAR_PYPI, typosquatWeight } from "../popular.js";
import { ageDays, asArray, asBool, asRecord, asString } from "../text.js";
export async function inspectPypi(specName, deps) {
    const name = specName.toLowerCase();
    const page = `https://pypi.org/project/${encodeURIComponent(name)}/`;
    const endpoint = `https://pypi.org/pypi/${encodeURIComponent(name)}/json`;
    let response;
    try {
        response = await fetchCachedJson(endpoint, deps, {
            headers: { accept: "application/json" },
            maxBytes: 5_000_000,
            validate: (json) => asRecord(json.info) !== null,
        });
    }
    catch (err) {
        throw new CheckError(`PyPI request failed for ${name}: ${err instanceof Error ? err.message : String(err)}`, 4, "upstream");
    }
    if (response.status === 404)
        return notFound("pypi", name, page);
    if (response.status !== 200)
        throw new CheckError(`PyPI returned HTTP ${response.status} for ${name}.`, 4, "upstream");
    const json = asRecord(parseJson(response.text));
    const info = asRecord(json?.info);
    if (!info)
        throw new CheckError(`PyPI returned an unexpected payload for ${name}.`, 4, "upstream");
    const releases = asRecord(json?.releases) ?? {};
    let earliest;
    let latestYanked = false;
    let latestReason;
    for (const files of Object.values(releases)) {
        for (const file of asArray(files)) {
            const record = asRecord(file);
            const uploaded = asString(record?.upload_time) ?? asString(record?.upload_time_iso_8601);
            if (uploaded && (!earliest || uploaded < earliest))
                earliest = uploaded;
        }
    }
    const version = asString(info.version);
    if (version && asArray(releases[version]).length > 0) {
        const files = asArray(releases[version]);
        latestYanked = files.every((file) => asBool(asRecord(file)?.yanked) === true);
        latestReason = asString(asRecord(files[0])?.yanked_reason);
    }
    const age = ageDays(earliest, deps.now());
    const typosquat = findTyposquat(name, POPULAR_PYPI);
    const vulns = asArray(json?.vulnerabilities);
    const evidence = [];
    const summary = asString(info.summary) ?? "";
    const description = asString(info.description) ?? "";
    if (typosquat) {
        evidence.push({
            id: "package.typosquat",
            level: "risk",
            title: "Package name is very close to a popular package",
            detail: `“${name}” is edit distance ${typosquat.distance} from “${typosquat.popular}”. Confirm the name before installing.`,
            url: page,
            weight: typosquatWeight(typosquat.distance, age, Object.keys(releases).length),
            source: "builtin",
        });
    }
    pushNameSignals(evidence, "pypi", name, page);
    if (latestYanked) {
        evidence.push({
            id: "pypi.yanked",
            level: "risk",
            title: "Latest release is yanked",
            detail: `${name} ${version ?? ""} is yanked${latestReason ? `: ${latestReason}` : "."}`,
            url: page,
            weight: 25,
            source: "builtin",
        });
    }
    if (vulns.length > 0) {
        const ids = vulns
            .map((item) => asString(asRecord(item)?.id) ?? asArray(asRecord(item)?.aliases).map((alias) => asString(alias)).find((alias) => Boolean(alias)))
            .filter((id) => Boolean(id))
            .slice(0, 5);
        evidence.push({
            id: "pypi.known-vulnerabilities",
            level: "risk",
            title: "PyPI lists known vulnerabilities",
            detail: `PyPI lists ${vulns.length} vulnerability record(s)${ids.length ? `: ${ids.join(", ")}` : ""}. Check whether they affect the version you would install.`,
            url: page,
            weight: 20,
            source: "builtin",
        });
    }
    evidence.unshift({
        id: "pypi.overview",
        level: "info",
        title: "PyPI project",
        detail: `${name} ${version ?? ""}${earliest ? ` — first upload ${earliest.slice(0, 10)}` : ""}${age !== undefined ? ` (${age} days ago)` : ""}. ${summary}`.trim(),
        url: page,
        source: "builtin",
    });
    const facts = {
        hasInstallScript: false,
        hasSuspiciousInstallScript: false,
        typosquat: Boolean(typosquat),
        vulnerabilityCount: vulns.length,
    };
    if (age !== undefined)
        facts.ageDays = age;
    if (typosquat)
        facts.typosquatDistance = typosquat.distance;
    return {
        target: { kind: "pypi", label: name, url: page },
        evidence,
        notes: [],
        limitations: [
            "PyPI check uses project metadata only. Wheels and sdists are not downloaded or executed in v0.1, so install-time code inside them is invisible.",
        ],
        context: {
            kind: "pypi",
            facts,
            primaryUrl: page,
            texts: {
                description: `${summary}\n${description}`.slice(0, 100_000),
                readme: description.slice(0, 100_000),
            },
        },
    };
}
