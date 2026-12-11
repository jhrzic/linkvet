import { CheckError } from "../errors.js";
import { fetchLimited, parseJson } from "../http.js";
import { GITHUB_SETTING_HINT, githubToken } from "../runtime-config.js";
import { ageDays, asArray, asBool, asNumber, asRecord, asString, looksBinary, networkScriptReason, redact } from "../text.js";
import { extractNpmLockfileNames, findLockfileTyposquats } from "./npm.js";
const INSTALL_KEYS = ["install", "preinstall", "postinstall"];
const MAX_FILES = 12;
const TREE_MAX_BYTES = 1_500_000;
const LOCKFILE_MAX_BYTES = 1_500_000;
const LOCKFILE_MAX_FILES = 3;
const LOCKFILE_BASENAME = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json)$/i;
export async function inspectGithub(target, deps) {
    const { owner, repo } = target;
    const repoUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const repoResponse = await githubFetch(repoUrl, deps);
    if (repoResponse.status === 404) {
        throw new CheckError(`GitHub repository ${owner}/${repo} was not found (or is private).`, 3, "not-found");
    }
    assertOk(repoResponse, `GitHub repository ${owner}/${repo}`);
    const repoJson = asRecord(parseJson(repoResponse.text));
    if (!repoJson)
        throw new CheckError(`GitHub returned an unexpected payload for ${owner}/${repo}.`, 4, "upstream");
    const branch = asString(repoJson.default_branch) ?? "main";
    const htmlUrl = asString(repoJson.html_url) ?? target.url;
    const stars = asNumber(repoJson.stargazers_count) ?? 0;
    const forks = asNumber(repoJson.forks_count) ?? 0;
    const isFork = asBool(repoJson.fork) ?? false;
    const description = asString(repoJson.description) ?? "";
    const createdAt = asString(repoJson.created_at);
    const repoAge = ageDays(createdAt, deps.now());
    const parent = asRecord(repoJson.parent);
    const parentFull = asString(parent?.full_name);
    const parentStars = asNumber(parent?.stargazers_count);
    const parentBranch = asString(parent?.default_branch) ?? "main";
    const parentHtml = asString(parent?.html_url);
    const ownerLogin = asString(asRecord(repoJson.owner)?.login) ?? owner;
    const [userResponse, readmeResponse, treeResponse, starResponse, contribResponse, releaseResponse] = await Promise.all([
        githubFetch(`https://api.github.com/users/${encodeURIComponent(ownerLogin)}`, deps).catch(() => null),
        githubFetch(`${repoUrl}/readme`, deps).catch(() => null),
        githubFetch(`${repoUrl}/git/trees/${encodeURIComponent(branch)}?recursive=1`, deps, { maxBytes: TREE_MAX_BYTES }).catch(() => null),
        githubFetch(`${repoUrl}/stargazers?per_page=30`, deps).catch(() => null),
        githubFetch(`${repoUrl}/contributors?per_page=15`, deps).catch(() => null),
        githubFetch(`${repoUrl}/releases?per_page=5`, deps).catch(() => null),
    ]);
    const user = userResponse && userResponse.status === 200 ? asRecord(parseJson(userResponse.text)) : null;
    const ownerCreated = asString(user?.created_at);
    const ownerAge = ageDays(ownerCreated, deps.now());
    const readme = decodeReadme(readmeResponse && readmeResponse.status === 200 ? parseJson(readmeResponse.text) : null);
    const parsedTree = treeResponse && treeResponse.status === 200 ? safeRecord(treeResponse.text) : null;
    let tree = asArray(parsedTree?.tree).map(treeEntry).filter((entry) => entry !== null);
    let truncated = asBool(parsedTree?.truncated) ?? false;
    if (tree.length === 0) {
        const contents = await githubFetch(`${repoUrl}/contents?ref=${encodeURIComponent(branch)}`, deps).catch(() => null);
        const listing = contents && contents.status === 200 ? safeJson(contents.text) : null;
        tree = asArray(listing).map(contentsEntry).filter((entry) => entry !== null);
        if (tree.length > 0)
            truncated = true;
    }
    const stargazers = normalizeStargazers(starResponse && starResponse.status === 200 ? parseJson(starResponse.text) : []);
    const contributors = contribResponse && contribResponse.status === 200 ? asArray(parseJson(contribResponse.text)) : [];
    const releases = releaseResponse && releaseResponse.status === 200 ? asArray(parseJson(releaseResponse.text)) : [];
    const notes = [];
    const evidence = [];
    if (!user)
        notes.push("Owner profile could not be loaded, so account age was skipped.");
    if (tree.length === 0)
        notes.push("File tree could not be loaded. Manifests and the README were still checked when available.");
    if (truncated)
        notes.push("The file tree was truncated. The scan covers the root and a sample, not every file.");
    if (starResponse && (starResponse.status === 401 || starResponse.status === 403)) {
        notes.push(`Stargazer sample was skipped. GitHub requires ${GITHUB_SETTING_HINT} before it will list who starred a repository.`);
    }
    else if (starResponse && starResponse.status !== 200) {
        notes.push("Stargazer sample could not be loaded.");
    }
    const selected = selectFiles(tree, tree.length > 800 ? 6 : MAX_FILES);
    const [downloaded, lockfileAudit] = await Promise.all([
        downloadFiles(owner, repo, branch, selected, deps),
        auditLockfiles(owner, repo, branch, tree, deps),
    ]);
    notes.push(...lockfileAudit.notes);
    const parentScripts = isFork && parentFull ? await readParentScripts(parentFull, parentBranch, deps, notes) : undefined;
    const packageFiles = downloaded.filter((file) => file.path.endsWith("package.json"));
    const scriptMap = new Map();
    for (const file of packageFiles)
        scriptMap.set(file.path, readScripts(file.text));
    let hasPostinstall = false;
    let hasSuspiciousInstall = false;
    const installHits = [];
    let installUrl;
    for (const [filePath, scripts] of scriptMap) {
        for (const key of INSTALL_KEYS) {
            const script = scripts[key];
            if (!script)
                continue;
            hasPostinstall = true;
            const reason = networkScriptReason(script);
            if (!reason)
                continue;
            hasSuspiciousInstall = true;
            installUrl ??= blobUrl(owner, repo, branch, filePath);
            installHits.push(`${filePath} ${key} ${reason}: ${redact(script).slice(0, 160)}`);
        }
    }
    if (installHits.length > 0) {
        evidence.push({
            id: "install-script.network",
            level: "risk",
            title: "Install script contacts the network or a shell",
            detail: installHits.slice(0, 3).join(" | "),
            url: installUrl,
            weight: 60,
            source: "builtin",
        });
    }
    if (isFork && parentFull && parentScripts && (parentStars ?? 0) >= 200) {
        const drift = INSTALL_KEYS.filter((key) => {
            const child = [...scriptMap.values()].some((scripts) => scripts[key] && scripts[key] !== parentScripts[key]);
            return child;
        });
        if (drift.length > 0) {
            const suspicious = [...scriptMap.values()].some((scripts) => drift.some((key) => scripts[key] && networkScriptReason(scripts[key])));
            evidence.push({
                id: "github.fork-install-drift",
                level: "risk",
                title: "Fork changes install scripts from a popular parent",
                detail: `This fork changes ${drift.join(", ")} compared with ${parentFull} (${parentStars} stars).`,
                url: parentHtml,
                weight: suspicious ? 55 : 20,
                source: "builtin",
            });
        }
    }
    const filesText = downloaded.map((file) => `===== FILE ${file.path} =====\n${file.text}`).join("\n\n");
    pushGrouped(evidence, downloaded.flatMap((file) => codeSignals(file.path, file.text, blobUrl(owner, repo, branch, file.path))));
    evidence.push(...lockfileAudit.evidence);
    const binaries = tree.filter((entry) => entry.type === "blob" && !isSkippedPath(entry.path) && isRiskyBinary(entry.path));
    if (binaries.length > 0) {
        const named = binaries.filter((entry) => /crack|keygen|miner|stealer/i.test(entry.path) || /\.scr$/i.test(entry.path));
        const sample = (named.length > 0 ? named : binaries).slice(0, 5).map((entry) => entry.path).join(", ");
        evidence.push({
            id: "github.binary-in-tree",
            level: "risk",
            title: "Executable or script committed in the repository",
            detail: `${binaries.length} executable or script path(s) in the source tree, including ${sample}. They were not executed.`,
            url: blobUrl(owner, repo, branch, binaries[0].path),
            weight: named.length > 0 ? 30 : 15,
            source: "builtin",
        });
    }
    const releaseHits = [];
    for (const release of releases) {
        const record = asRecord(release);
        if (!record)
            continue;
        const releaseUrl = asString(record.html_url) ?? htmlUrl;
        for (const asset of asArray(record.assets)) {
            const item = asRecord(asset);
            const name = asString(item?.name) ?? "";
            if (!name)
                continue;
            const suspiciousName = /crack|keygen|miner|stealer/i.test(name);
            const riskyExt = /\.(exe|scr|bat|cmd|msi|dll)$/i.test(name);
            if (riskyExt && (suspiciousName || (repoAge !== undefined && repoAge < 14))) {
                releaseHits.push({
                    name,
                    url: asString(item?.browser_download_url) ?? releaseUrl,
                    weight: suspiciousName ? 35 : 25,
                });
            }
        }
    }
    if (releaseHits.length > 0) {
        const worst = releaseHits.reduce((best, hit) => (hit.weight > best.weight ? hit : best));
        evidence.push({
            id: "github.release-asset",
            level: "risk",
            title: "Release asset looks risky",
            detail: `${releaseHits.length} risky release asset(s), including ${releaseHits.slice(0, 4).map((hit) => hit.name).join(", ")}${repoAge !== undefined && repoAge < 14 ? ` on a ${repoAge}-day-old repository` : ""}.`,
            url: worst.url,
            weight: worst.weight,
            source: "builtin",
        });
    }
    const withAge = stargazers.filter((user) => user.created_at);
    const young = withAge.filter((user) => (ageDays(user.created_at, deps.now()) ?? 999) < 30);
    const empty = stargazers.filter((user) => user.publicRepos === 0 && user.followers === 0);
    const youngRatio = withAge.length ? young.length / withAge.length : 0;
    const emptyRatio = stargazers.length ? empty.length / stargazers.length : 0;
    if (withAge.length >= 8 && (youngRatio >= 0.6 || emptyRatio >= 0.7)) {
        const reasons = [];
        if (youngRatio >= 0.6)
            reasons.push(`${young.length} of ${withAge.length} sampled stargazers are accounts younger than 30 days`);
        if (emptyRatio >= 0.7)
            reasons.push(`${empty.length} of ${stargazers.length} sampled stargazers have no public repos and no followers`);
        evidence.push({
            id: "github.fake-stargazers",
            level: "risk",
            title: "Stargazer sample looks inorganic",
            detail: `${reasons.join("; ")}. This is a sample of the first page, not a full census.`,
            url: `${htmlUrl}/stargazers`,
            weight: 40,
            source: "builtin",
        });
    }
    else if (stargazers.length > 0 && stargazers.length < 8) {
        notes.push(`Only ${stargazers.length} stargazer(s) were returned; the fake-star sample needs at least 8.`);
    }
    if (repoAge !== undefined && repoAge > 0 && repoAge < 60 && stars / repoAge >= 100) {
        evidence.push({
            id: "github.star-growth",
            level: "risk",
            title: "Star count grew very quickly",
            detail: `About ${Math.round(stars / repoAge)} stars per day over ${repoAge} days (${stars} stars).`,
            url: htmlUrl,
            weight: 25,
            source: "builtin",
        });
    }
    const contributorCount = contributors.length;
    if (contributorCount <= 1 && (ownerAge ?? 999) < 14 && stars >= 200) {
        evidence.push({
            id: "github.new-owner-popular",
            level: "risk",
            title: "New account with a lot of stars and almost no contributors",
            detail: `The owner account is ${ownerAge} days old, the repo has ${stars} stars, and the contributor sample has ${contributorCount} account(s).`,
            url: asString(user?.html_url) ?? htmlUrl,
            weight: 15,
            source: "builtin",
        });
    }
    evidence.unshift({
        id: "github.overview",
        level: "info",
        title: "Repository overview",
        detail: `${owner}/${repo} was created ${createdAt ?? "at an unknown time"}${repoAge !== undefined ? ` (${repoAge} days ago)` : ""}, with ${stars} stars and ${forks} forks.${isFork && parentFull ? ` It is a fork of ${parentFull}.` : ""}`,
        url: htmlUrl,
        source: "builtin",
    });
    if (ownerCreated) {
        evidence.push({
            id: "github.owner",
            level: "info",
            title: "Owner account",
            detail: `${ownerLogin} was created ${ownerCreated}${ownerAge !== undefined ? ` (${ownerAge} days ago)` : ""}.`,
            url: asString(user?.html_url),
            source: "builtin",
        });
    }
    evidence.push({
        id: "github.files-sampled",
        level: "info",
        title: "Files sampled",
        detail: `Read ${downloaded.length} text file(s) from ${tree.length} tree entries. Nothing was executed.`,
        url: htmlUrl,
        source: "builtin",
    });
    const facts = {
        stars,
        forks,
        isFork,
        hasPostinstall,
        hasSuspiciousInstallScript: hasSuspiciousInstall,
        stargazerSampleSize: stargazers.length,
        youngStargazerRatio: Number(youngRatio.toFixed(2)),
        emptyStargazerRatio: Number(emptyRatio.toFixed(2)),
        contributorCount,
        hasBinaryInTree: tree.some((entry) => entry.type === "blob" && isRiskyBinary(entry.path)),
    };
    if (repoAge !== undefined)
        facts.repoAgeDays = repoAge;
    if (ownerAge !== undefined)
        facts.ownerAgeDays = ownerAge;
    if (parentStars !== undefined)
        facts.parentStars = parentStars;
    if (lockfileAudit.namesChecked !== undefined) {
        facts.lockfileNamesChecked = lockfileAudit.namesChecked;
        facts.lockfileTyposquats = lockfileAudit.typosquats;
    }
    const packageScripts = [...scriptMap.entries()].map(([filePath, scripts]) => `${filePath}\n${JSON.stringify(scripts)}`).join("\n");
    return {
        target: { kind: "github", label: `${owner}/${repo}`, url: htmlUrl },
        notes,
        limitations: [
            "GitHub scan uses the public API plus a sample of small text files, stargazers, and dependency names from package-lock.json or npm-shrinkwrap.json when those files are present. It does not clone the repo, run its code, or download package tarballs. yarn.lock and pnpm-lock.yaml names are not checked.",
        ],
        evidence,
        context: {
            kind: "github",
            facts,
            primaryUrl: htmlUrl,
            texts: {
                readme: readme.slice(0, 100_000),
                description,
                files: filesText.slice(0, 180_000),
                fileNames: tree.map((entry) => entry.path).join("\n").slice(0, 100_000),
                packageScripts,
            },
        },
    };
}
export function selectLockfiles(entries) {
    const byDir = new Map();
    for (const entry of entries) {
        if (entry.type !== "blob" || isSkippedPath(entry.path) || !LOCKFILE_BASENAME.test(entry.path))
            continue;
        const dir = directoryOf(entry.path);
        const list = byDir.get(dir) ?? [];
        list.push(entry);
        byDir.set(dir, list);
    }
    const preferred = [];
    for (const list of byDir.values()) {
        const shrink = list.filter((entry) => /npm-shrinkwrap\.json$/i.test(entry.path)).sort((a, b) => a.path.localeCompare(b.path));
        const locks = list.filter((entry) => /package-lock\.json$/i.test(entry.path)).sort((a, b) => a.path.localeCompare(b.path));
        const chosen = shrink[0] ?? locks[0];
        if (chosen)
            preferred.push(chosen);
    }
    const byDepth = (a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path);
    const readable = preferred.filter((entry) => (entry.size ?? 0) <= LOCKFILE_MAX_BYTES).sort(byDepth);
    const oversized = preferred.filter((entry) => (entry.size ?? 0) > LOCKFILE_MAX_BYTES).sort(byDepth);
    return {
        selected: readable.slice(0, LOCKFILE_MAX_FILES),
        oversized,
        extraCount: Math.max(0, readable.length - LOCKFILE_MAX_FILES),
    };
}
export function selectFiles(entries, limit = MAX_FILES) {
    const ranked = entries
        .filter((entry) => entry.type === "blob" && interesting(entry))
        .sort((a, b) => rank(a.path) - rank(b.path) || a.path.length - b.path.length);
    const manifests = [];
    const rest = [];
    for (const entry of ranked) {
        if (/(^|\/)(package\.json|pyproject\.toml|setup\.py)$/.test(entry.path)) {
            if (manifests.length < 4)
                manifests.push(entry);
        }
        else {
            rest.push(entry);
        }
    }
    return [...manifests, ...rest].slice(0, limit);
}
function interesting(entry) {
    if ((entry.size ?? 0) > 100_000)
        return false;
    const lower = entry.path.toLowerCase();
    if (isSkippedPath(lower))
        return false;
    if (/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|npm-shrinkwrap\.json)$/.test(lower))
        return false;
    if (/\.(?:min\.js|min\.mjs|map)$/.test(lower))
        return false;
    if (/(^|\/)package\.json$/.test(lower))
        return true;
    if (/(^|\/)(pyproject\.toml|setup\.py|setup\.cfg|requirements\.txt)$/.test(lower))
        return true;
    if (lower.includes(".github/workflows/") && /\.ya?ml$/.test(lower))
        return true;
    if (/(crack|keygen|miner|stealer)/i.test(lower) && /\.(?:js|mjs|cjs|exe|scr|ps1|sh|bat|cmd|zip|dll|py)$/.test(lower))
        return true;
    return /\.(mjs|cjs|js|ts|tsx|jsx|py|sh|ps1|bat|cmd)$/.test(lower);
}
function rank(filePath) {
    let score = filePath.split("/").length;
    if (/package\.json$|pyproject\.toml$|setup\.py$/.test(filePath))
        score -= 10;
    if (filePath.includes(".github/workflows/"))
        score -= 8;
    if (/(crack|keygen|miner|stealer)/i.test(filePath))
        score -= 8;
    return score;
}
function isSkippedPath(filePath) {
    return /(^|\/)(node_modules|vendor|dist|build|coverage|\.git|venv|__pycache__)(\/|$)/.test(filePath.toLowerCase());
}
function isRiskyBinary(filePath) {
    return /\.(exe|scr|bat|cmd|msi|dll)$/i.test(filePath);
}
function codeSignals(filePath, content, url) {
    const items = [];
    const hex = content.match(/\\x[0-9a-fA-F]{2}/g);
    if ((hex?.length ?? 0) >= 40) {
        items.push({
            id: "code.hex-obfuscation",
            level: "risk",
            title: "Dense hex escapes",
            detail: `${filePath} contains ${hex?.length} hex escapes.`,
            url,
            weight: 35,
            source: "builtin",
        });
    }
    if (/new\s+Function\s*\(/.test(content) && /atob\s*\(|fromCharCode|\\x[0-9a-fA-F]{2}/.test(content)) {
        items.push({
            id: "code.function-constructor",
            level: "risk",
            title: "Dynamic Function constructor next to encoded text",
            detail: `${filePath} builds code with new Function and also decodes or hex-escapes text.`,
            url,
            weight: 40,
            source: "builtin",
        });
    }
    return items;
}
function pushGrouped(evidence, items) {
    const groups = new Map();
    for (const item of items) {
        const list = groups.get(item.id) ?? [];
        list.push(item);
        groups.set(item.id, list);
    }
    for (const group of groups.values()) {
        const best = group.reduce((current, item) => ((item.weight ?? 0) > (current.weight ?? 0) ? item : current));
        evidence.push({
            ...best,
            weight: Math.max(...group.map((item) => item.weight ?? 0)),
            detail: group.length === 1 ? best.detail : `${group.length} files. ${group.slice(0, 3).map((item) => item.detail).join(" ")}`,
        });
    }
}
function safeJson(text) {
    try {
        return parseJson(text);
    }
    catch {
        return null;
    }
}
function safeRecord(text) {
    return asRecord(safeJson(text));
}
function contentsEntry(value) {
    const record = asRecord(value);
    const path = asString(record?.path);
    const type = asString(record?.type);
    if (!path || !type)
        return null;
    return { path, type: type === "file" ? "blob" : "tree", size: asNumber(record?.size) };
}
function treeEntry(value) {
    const record = asRecord(value);
    const path = asString(record?.path);
    const type = asString(record?.type);
    if (!path || !type)
        return null;
    return { path, type, size: asNumber(record?.size) };
}
function normalizeStargazers(payload) {
    return asArray(payload).flatMap((entry) => {
        const record = asRecord(entry);
        const user = asRecord(record?.user) ?? record;
        if (!user)
            return [];
        return [{
                login: asString(user.login),
                created_at: asString(user.created_at),
                publicRepos: asNumber(user.public_repos) ?? 0,
                followers: asNumber(user.followers) ?? 0,
            }];
    });
}
function decodeReadme(payload) {
    const record = asRecord(payload);
    const content = asString(record?.content);
    if (!content)
        return "";
    if (asString(record?.encoding) === "base64")
        return Buffer.from(content.replace(/\n/g, ""), "base64").toString("utf8");
    return content;
}
function readScripts(text) {
    try {
        const scripts = asRecord(asRecord(JSON.parse(text))?.scripts);
        if (!scripts)
            return {};
        const out = {};
        for (const [key, value] of Object.entries(scripts)) {
            if (typeof value === "string")
                out[key] = value;
        }
        return out;
    }
    catch {
        return {};
    }
}
async function readParentScripts(fullName, branch, deps, notes) {
    const [parentOwner, parentRepo] = fullName.split("/");
    const url = rawUrl(parentOwner, parentRepo, branch, "package.json");
    try {
        const response = await fetchLimited(url, deps, { headers: { accept: "text/plain" } });
        if (response.status === 404)
            return {};
        if (response.status !== 200) {
            notes.push(`Could not compare install scripts with parent ${fullName} (HTTP ${response.status}).`);
            return undefined;
        }
        return readScripts(response.text);
    }
    catch {
        notes.push(`Could not compare install scripts with parent ${fullName}.`);
        return undefined;
    }
}
async function auditLockfiles(owner, repo, branch, tree, deps) {
    const choice = selectLockfiles(tree);
    const notes = [];
    if (choice.extraCount === 1)
        notes.push("1 more package lockfile was not checked.");
    else if (choice.extraCount > 1)
        notes.push(`${choice.extraCount} more package lockfiles were not checked.`);
    if (choice.oversized.length === 1) {
        notes.push(`${choice.oversized[0].path} is larger than 1.5 MB, so its dependency names were not checked.`);
    }
    else if (choice.oversized.length > 1) {
        const sample = choice.oversized.slice(0, 3).map((entry) => entry.path).join(", ");
        notes.push(`${choice.oversized.length} package lockfiles are larger than 1.5 MB, including ${sample}, so their dependency names were not checked.`);
    }
    const parsed = await Promise.all(choice.selected.map((file) => readLockfile(owner, repo, branch, file, deps)));
    for (const file of parsed) {
        if (file.error === "fetch")
            notes.push(`${file.path} could not be read, so its dependency names were not checked.`);
        else if (file.error === "size")
            notes.push(`${file.path} is larger than 1.5 MB, so its dependency names were not checked.`);
        else if (file.error === "parse")
            notes.push(`${file.path} could not be parsed, so its dependency names were not checked.`);
        else if (file.error === "shape")
            notes.push(`${file.path} is not an npm lockfile, so its dependency names were not checked.`);
        else if (file.truncated)
            notes.push(`${file.path} lists ${file.total} dependency names. Checked the first ${file.names.length}.`);
    }
    const readable = parsed.filter((file) => !file.error);
    const sawLockfile = choice.selected.length > 0 || choice.oversized.length > 0 || choice.extraCount > 0;
    const hasPackageJson = tree.some((entry) => entry.type === "blob" && !isSkippedPath(entry.path) && /(^|\/)package\.json$/i.test(entry.path));
    if (hasPackageJson && !sawLockfile) {
        notes.push("A package.json is present, but no package-lock.json or npm-shrinkwrap.json was found, so dependency names were not checked.");
    }
    if (readable.length === 0)
        return { evidence: [], notes, typosquats: 0 };
    const uniqueNames = new Set();
    const hits = [];
    const hitIndex = new Map();
    for (const file of readable) {
        for (const name of file.names)
            uniqueNames.add(name);
        for (const hit of findLockfileTyposquats(file.names)) {
            const existing = hitIndex.get(hit.name);
            if (existing) {
                if (!existing.paths.includes(file.path))
                    existing.paths.push(file.path);
                continue;
            }
            const row = { hit, paths: [file.path] };
            hitIndex.set(hit.name, row);
            hits.push(row);
        }
    }
    const files = readable.map((file) => file.path);
    const evidence = [{
            id: "github.lockfile-audited",
            level: "info",
            title: "Lockfile dependency names checked",
            detail: `Checked ${uniqueNames.size} dependency ${uniqueNames.size === 1 ? "name" : "names"} in ${fileList(files)}. Package tarballs were not downloaded.`,
            url: blobUrl(owner, repo, branch, files[0]),
            source: "builtin",
        }];
    const scored = hits.filter((row) => row.hit.scored);
    const weak = hits.filter((row) => !row.hit.scored);
    if (scored.length > 0) {
        const weight = Math.max(...scored.map((row) => row.hit.weight));
        const shown = scored.slice(0, 3).map((row) => `“${row.hit.name}” is edit distance ${row.hit.distance} from “${row.hit.popular}”`);
        const more = scored.length > 3 ? `, and ${scored.length - 3} more` : "";
        const where = fileList([...new Set(scored.flatMap((row) => row.paths))]);
        const noun = scored.length === 1 ? "a name close to a popular package" : `${scored.length} names close to popular packages`;
        evidence.push({
            id: "lockfile.typosquat",
            level: "risk",
            title: "Lockfile names a package close to a popular package",
            detail: `${where} includes ${noun}: ${shown.join("; ")}${more}. Confirm the ${scored.length === 1 ? "name" : "names"} before installing. Package tarballs were not downloaded.`,
            url: blobUrl(owner, repo, branch, scored[0].paths[0]),
            weight,
            source: "builtin",
        });
    }
    if (weak.length > 0) {
        const shown = weak.slice(0, 3).map((row) => `“${row.hit.name}” is edit distance ${row.hit.distance} from “${row.hit.popular}”`);
        const more = weak.length > 3 ? `, and ${weak.length - 3} more` : "";
        const where = fileList([...new Set(weak.flatMap((row) => row.paths))]);
        const noun = weak.length === 1 ? "a weak match" : `${weak.length} weak matches`;
        evidence.push({
            id: "lockfile.typosquat",
            level: "info",
            title: "Lockfile name is a weak match",
            detail: `${where} includes ${noun}: ${shown.join("; ")}${more}. A name under 6 characters, or a two-edit match, does not change the score. Package tarballs were not downloaded.`,
            url: blobUrl(owner, repo, branch, weak[0].paths[0]),
            weight: weak[0].hit.weight,
            source: "builtin",
        });
    }
    return { evidence, notes, namesChecked: uniqueNames.size, typosquats: scored.length };
}
async function readLockfile(owner, repo, branch, file, deps) {
    try {
        const response = await fetchLimited(rawUrl(owner, repo, branch, file.path), deps, {
            headers: { accept: "application/json, text/plain;q=0.9" },
            maxBytes: LOCKFILE_MAX_BYTES,
        });
        if (response.status !== 200)
            return { path: file.path, names: [], total: 0, truncated: false, error: "fetch" };
        const extracted = extractNpmLockfileNames(response.text);
        const filledCap = response.bytes.byteLength >= LOCKFILE_MAX_BYTES && (file.size === undefined || file.size > LOCKFILE_MAX_BYTES);
        if (filledCap && extracted.error === "parse") {
            return { path: file.path, names: [], total: 0, truncated: false, error: "size" };
        }
        return {
            path: file.path,
            names: extracted.names,
            total: extracted.total,
            truncated: extracted.truncated,
            error: extracted.error,
        };
    }
    catch {
        return { path: file.path, names: [], total: 0, truncated: false, error: "fetch" };
    }
}
function directoryOf(filePath) {
    const index = filePath.lastIndexOf("/");
    return index === -1 ? "" : filePath.slice(0, index);
}
function depth(filePath) {
    return filePath.split("/").length;
}
function fileList(paths) {
    if (paths.length <= 1)
        return paths[0] ?? "the lockfile";
    if (paths.length === 2)
        return `${paths[0]} and ${paths[1]}`;
    return `${paths.slice(0, -1).join(", ")}, and ${paths[paths.length - 1]}`;
}
async function downloadFiles(owner, repo, branch, files, deps) {
    const results = await Promise.all(files.map(async (file) => {
        try {
            const response = await fetchLimited(rawUrl(owner, repo, branch, file.path), deps, { headers: { accept: "text/plain" } });
            if (response.status !== 200 || looksBinary(response.bytes))
                return null;
            return { path: file.path, text: response.text.slice(0, 80_000) };
        }
        catch {
            return null;
        }
    }));
    return results.filter((file) => file !== null);
}
function rawUrl(owner, repo, branch, filePath) {
    const encoded = filePath.split("/").map((part) => encodeURIComponent(part)).join("/");
    return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encoded}`;
}
function blobUrl(owner, repo, branch, filePath) {
    return `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(branch)}/${filePath.split("/").map(encodeURIComponent).join("/")}`;
}
async function githubFetch(url, deps, extra = {}) {
    const headers = {
        accept: extra.accept ?? "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
    };
    const token = githubToken(deps.env);
    if (token && new URL(url).hostname === "api.github.com")
        headers.authorization = `Bearer ${token}`;
    const response = await fetchLimited(url, deps, { headers, maxBytes: extra.maxBytes });
    if ((response.status === 403 || response.status === 429) && response.headers.get("x-ratelimit-remaining") === "0") {
        throw new CheckError(`GitHub API rate limit exceeded. Set ${GITHUB_SETTING_HINT} and try again.`, 4, "rate-limit");
    }
    return response;
}
function assertOk(response, label) {
    if (response.status === 403 || response.status === 429) {
        throw new CheckError(`${label} was refused by GitHub (HTTP ${response.status}). Set ${GITHUB_SETTING_HINT} if you are rate limited.`, 4, "upstream");
    }
    if (response.status >= 500 || response.status === 0) {
        throw new CheckError(`${label} could not be loaded (HTTP ${response.status}).`, 4, "upstream");
    }
    if (response.status !== 200) {
        throw new CheckError(`${label} could not be loaded (HTTP ${response.status}).`, 4, "upstream");
    }
}
