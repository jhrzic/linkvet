# Verified Safe Directory & Quarantine Design Note

Status: **Proposal / Prototype** (not yet live in production `v0.2.0-beta.2`).

## 1. Verified Safe Directory (SEO / AEO Prototype)

When LinkVet screens a public GitHub repository, npm/PyPI package, MCP server, or AI agent skill and finds no high-risk signals, the target can be indexed in a static, tagged directory at `/directory/`.

- **Structured Data (SEO / AEO):** Each directory page emits Schema.org `ItemList` containing `SoftwareApplication` entries with canonical URL, category keywords, and `dateModified` timestamp so search engines and answer engines can parse verified metadata cleanly.
- **Category Tags:** `mcp`, `claude-code`, `cursor`, `vs-code`, `skill`, `npm`, `pypi`. The prototype in `site/directory.template.html` implements zero-JS pure-CSS radio filtering to remain strictly compliant with `netlify.toml`'s `Content-Security-Policy` (`default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:`).
- **Scope:** A directory listing records a *heuristic metadata check at a point in time* — never a warranty or formal security audit.

## 2. Timestamped, Hash-Pinned Badge Wrapper

Safe listings ship a static SVG badge wrapper (sample: `site/badges/linkvet-safe-sample.svg`) containing:

1. The LinkVet check mark icon
2. Status pill (`SAFE`)
3. Exact scan timestamp in UTC (`YYYY-MM-DD HH:MM UTC`)
4. Immutable pinned reference: a commit SHA for a repository or skill, and a registry version plus integrity digest for a package. A version tag or package version alone is not enough, because those names can be moved or republished.

**Why pinning is mandatory:** A repository or package that scored `0/100` today can push a malicious `postinstall` script or compromised skill instruction tomorrow. Pinning the badge to an immutable timestamp and snapshot identifier ensures readers always know *which* snapshot was screened and when it was checked. The sample badge in `site/badges/linkvet-safe-sample.svg` is marked `SAMPLE` with placeholder fields; it is not a live listing.

## 3. Quarantine & Owner Notification Policy

Targets flagged as suspicious or high-risk (`BS`) must **never** be automatically published on a public "hall of shame" or blacklisted publicly without review.

### Why private/gated quarantine instead of public shaming
- **False-positive risk:** On the held-out test set documented in `docs/ACCURACY.md`, LinkVet has an overall false-positive rate of `0.031` (3.1%). Package false positives on that same set are 1 in 89 scored good packages (about 1.1%). Publishing unverified flags creates defamation, reputational harm, and abuse-vector risks (e.g., attackers gaming reports to smear competitors).
- **Responsible disclosure:** When a legitimate open-source repo is compromised (account takeover or malicious PR), giving the maintainer a private window to investigate and remediate protects users better than alerting opportunists.

### Proposed Quarantine Workflow
1. **Private Queue:** High-risk findings (`>= 60` or corroborated SkillSpector findings) enter an internal/gated quarantine queue storing the target URL, pinned commit/version hash, rule IDs, score breakdown, and UTC timestamp.
2. **Hash-Pinned Re-Scan & Appeal:** Maintainers can request a re-scan against a new commit hash or submit a false-positive appeal referencing the specific rule ID (e.g., via GitHub issue or `SECURITY.md` contact).
3. **Human-Verified Owner Notification:** No automated emails or GitHub issues are sent from raw heuristic scores. Owner outreach occurs *only* after high-confidence verification confirms genuine compromise or malicious behavior, using standard responsible disclosure channels (private security advisory or published security contact).
4. **Auto-Expiry / Staleness:** Directory entries and quarantine records both carry TTL/staleness markers so remediated packages can be re-evaluated cleanly.
