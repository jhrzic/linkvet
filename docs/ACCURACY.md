# How accurate is LinkVet?

v0.1 beta, measured 3 December 2026. LinkVet is a static heuristic. These numbers are from one labeled set, with no VirusTotal, Web Risk, URLScan, or LLM key set. A low score is not a guarantee.

The figures use the score verdict (suspicious or high). They do not use `conclusion`. An incomplete check with no signals stays in the legit score band and is not counted as a flag.

## Headline

The number that matters is the **held-out test split**. Rules were tuned on the train split only. Test false positives were written down and left in place.

Flagged means the verdict is suspicious or BS (risk 25 or more). Skipped rows are not in precision, recall, or the false-positive rate.

| Category | Before precision | Before recall | Before FPR | After precision | After recall | After FPR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 0.832 | 0.470 | 0.133 | 0.937 | 0.438 | 0.031 |
| Package | 0.983 | 0.573 | 0.018 | 0.984 | 0.596 | 0.011 |
| URL | 0.571 | 0.308 | 0.242 | 0.750 | 0.185 | 0.065 |
| Repo | — | — | 0 (3 good repos) | — | — | 0 (9 good repos) |

Test counts after tuning: 74 true positives, 5 false positives, 155 true negatives, 95 false negatives, 4 skipped. Before: 79 / 16 / 104 / 89, and 45 skipped.

URL false positives fell from 15 of 62 good sites to 4 of 62. URL recall fell with them. Most of that recall was brand infrastructure and ordinary redirects, which were also the false positives.

Package recall rose a little, and far more good packages were actually scored (38 test skips before, 3 after). The before package run died on registry documents larger than 200 KB.

Repo recall is not a number. All 12 known-bad repositories were already deleted, so they are skips, not misses and not detections.

Two harder cuts of the same test rows:

| Cut | Before P / R / FPR | After P / R / FPR |
| --- | --- | --- |
| BS only (risk ≥ 60, what the hook blocks) | 0.286 / 0.012 / 0.042 | 0.571 / 0.024 / 0.019 |
| Substantive flag (anything except “package not in the registry”) | 0.750 / 0.286 / 0.133 | 0.896 / 0.254 / 0.031 |

Substantive **package** recall on the test set is 0.298 after tuning (0.272 before). The headline package recall of 0.596 counts a missing name and an npm `*-security` placeholder as a detection. Those are useful “do not install” answers. They are not evidence that the scanner saw a payload.

## Train split, where the rules were judged

| Category | Before P / R / FPR | After P / R / FPR |
| --- | --- | --- |
| All | 0.845 / 0.498 / 0.110 | 1.000 / 0.484 / 0.000 |
| Package | 0.992 / 0.656 / 0.008 | 1.000 / 0.679 / 0.000 |
| URL | 0.536 / 0.246 / 0.220 | 1.000 / 0.172 / 0.000 |
| Repo | 0 / — / 0.167 (2 of 12) | — / — / 0.000 (0 of 23) |

Train false positives went from 29 to 0. High-severity false positives on train went from 9 to 0. That is the split the weights were fit to. It will look better than the test split, and it should not be quoted as the accuracy of the tool.

## Confusion matrix

Rows are the label. Columns are the verdict. After tuning.

Test:

|  | Legit | Suspicious | BS | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Known-bad | 95 | 70 | 4 | 0 |
| Known-good | 155 | 2 | 3 | 4 |

Train:

|  | Legit | Suspicious | BS | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Known-bad | 164 | 148 | 6 | 12 |
| Known-good | 362 | 0 | 0 | 14 |

The 12 skipped known-bad rows are the deleted repositories. The 14 skipped known-good train rows are 7 truncated PyPI documents and 7 truncated GitHub responses.

## What the datasets are

Retrieved 3 December 2026. 1,039 rows: 499 known-bad, 540 known-good. Nothing from a target was installed, cloned, or executed.

| Set | Rows | Source | Source date |
| --- | ---: | --- | --- |
| Bad npm | 200 | [osv.dev](https://osv.dev) `MAL-*` records for npm, fed by [ossf/malicious-packages](https://github.com/ossf/malicious-packages). Names resolved from `modified_id.csv`, not the 223 MB all.zip | index fetched 2026-12-03 |
| Bad PyPI | 100 | Same index, ecosystem PyPI | 2026-12-03 |
| Bad URL | 107 | [OpenPhish community feed](https://raw.githubusercontent.com/openphish/public_feed/refs/heads/main/feed.txt), at most two URLs per registrable domain | 2026-12-03 |
| Bad URL | 80 | [PhishTank](https://data.phishtank.com/data/online-valid.csv) verified and online. The public dump was reachable without an application key on this date | 2026-12-03 |
| Bad repo | 12 | Repositories named by Check Point in the [Stargazers Ghost Network](https://research.checkpoint.com/2024/stargazers-ghost-network/) report (2024-07-24) and the [Minecraft mod follow-up](https://research.checkpoint.com/2025/minecraft-mod-malware-stargazers/) (2025-06-18) | reports as dated |
| Good npm | 200 | [download-counts](https://registry.npmjs.org/download-counts/-/download-counts-2.20260901.0.tgz) top monthly downloads, excluding names that also appeared in the bad sample | snapshot 2026-09-01 |
| Good PyPI | 120 | [Hugovk top PyPI packages](https://hugovk.dev/top-pypi-packages/top-pypi-packages-30-days.min.json), last 30 days | last_update 2026-12-01 |
| Good URL | 180 | [Tranco top 1 million](https://tranco-list.eu/top-1m.csv.zip). List id 94LZ2 from the first list-id lookup; later lookups returned HTTP 429 | zip 2026-12-03 |
| Good repo | 40 | GitHub search `stars:>20000`, sorted by stars | 2026-12-03 |

URLhaus was not included. The text download returned HTTP 410 and the recent-URL API returned HTTP 401.

The academic ghost-network dumps (Zenodo, StarScout) were not downloaded. The Check Point write-ups already say those repositories were deleted. All 12 names in this set returned “not found” on the day of the run.

Each row in `bench/datasets/items.jsonl` stores `source`, `source_url`, `source_date`, and `retrieved`.

## Method

`bench/run.mjs` calls the same `checkLink` the CLI uses, with an empty environment so no token and no intel key is picked up. The positive class is “flagged”. A second class, “BS only”, is risk ≥ 60. A third, “substantive”, drops a flag whose only risk signal is `package.not-found`.

The split is `sha256(id)` first byte mod 10. Below 3 is test (about 30%). The rest is train. The function is `splitOf` in `bench/metrics.mjs`. Tuning looked at train errors only.

HTTP GET responses are cached on disk under `bench/cache/` (gitignored) so a retune does not burn the GitHub budget again. Rate-limit responses are not cached. A registry body that was cut at the byte cap and then failed to parse is treated as a miss.

The before run used a 9 second timeout. The after run used 20 seconds, because abbreviated npm metadata and full PyPI JSON are larger. Every URL was scored in both runs (367 of 367), so the timeout change is not what moved the URL numbers. The package skip count collapsed because parsing was fixed, not because of the extra seconds.

Skipped, and why:

- **GitHub rate limit, before run.** Unauthenticated core limit is 60 requests per hour. The before run recorded 20 repository rows as `github-rate-limit` and scored 15 repositories. The after run reused cached responses and did not record a rate-limit skip.
- **GitHub body cap, after run.** Eight popular repositories (`public-apis/public-apis`, `yt-dlp/yt-dlp`, `avelino/awesome-go`, `awesome-selfhosted/awesome-selfhosted`, `trimstray/the-book-of-secret-knowledge`, `anomalyco/opencode`, `openclaw/openclaw`, `morluto/rea`) failed JSON parse at 200,000 bytes. That is a truncated document, not a 429. They are out of the false-positive rate.
- **PyPI body cap.** Ten good packages still exceed 5 MB of JSON and were skipped: `pydantic-core`, `rpds-py`, `multidict`, `aiohttp`, `wrapt`, `ruff`, `sqlalchemy`, `regex`, `grpcio`, `coverage`.
- **Deleted repos.** All 12 ghost-network names. Exit behavior for a missing repo is a skip, not a verdict.
- **URLhaus.** Not in the set, as above.
- **Stargazer sample.** Without `GITHUB_TOKEN` GitHub returns 401 for the stargazer list. That signal is skipped on every repo. The rest of the check still runs. No fake-star number in this benchmark comes from a live stargazer sample.

## What changed between the two runs

Train false positives, and the change that removed them:

| Train false positive | Score | Change |
| --- | ---: | --- |
| `amazonvideo.com`, `google-analytics.com`, `adobe.io`, `amazon.dev`, `apple-dns.net`, `cloudflare.net`, `tiktokv.com`, `cdninstagram.com`, `googletagmanager.com`, `tiktokcdn.com` | 45–95 | Official domains for those brands. A lookalike must now sit on a name boundary, so `hicloudcam` is not `icloud` and `googletagmanager` is not a contain-match on `google`. |
| `sharepoint.com`, `windows.com`, `office.com`, `outlook.com`, `azure.com`, `amazonaws.com`, and other country or CDN redirects | 25–40 | A cross-domain redirect is ignored when either hop is an official brand host. Otherwise the weight is 15, under the alert line on its own. |
| `domaincontrol.com` (GoDaddy sinkhole to 127.0.0.1) | 90 | Weight 90 only when the URL itself is localhost, `.local`, a metadata address, or a raw private IP. A public name that resolves to a non-public address is weight 20, and it is still not fetched. |
| `NousResearch/hermes-agent` | 60 | The install script is `node -e` help text that mentions PowerShell. The word in prose is no longer an invocation. `powershell -enc` and `curl https://…` still match. |
| `obra/superpowers` | 30 | `hooks/run-hook.cmd` is no longer a hostile binary. Weight 30 remains for crack, keygen, miner, stealer, and `.scr`. |
| `amazonvideo.com` base64 | 25 | `long-base64-blob` no longer applies to URL page text. Homepage data URIs were the match. |
| `httpx2` on PyPI | 50 | Distance 1 stays weight 50. If the project is at least 180 days old and has at least 8 versions, distance 1 is weight 15 and distance 2 is weight 10. `httpx2` qualifies. `crossenv` does not: it is old but has a single holding version. |
| `@babel/core` | 50 | Introduced when large packuments started parsing, then removed. The unscoped part `core` is four letters and was distance 1 from `cors`. A scoped name whose unscoped part is shorter than 6 characters is compared only as the full string. |
| `vuejs/vue` | 40 | The crack rule matched `keygen: KeygenHTMLAttributes`. Bare `keygen` is no longer enough. `warez`, `cracked software`, and keygen/crack next to download, serial, or keygen still match. |

New signals, judged on train and then left alone:

- `package.impersonation` (weight 40). The last hyphen or underscore segment equals a popular name of at least 7 characters, or a glued suffix for `baileys` only. A prefix rule (`electron-to-chromium`) and a general suffix rule (`aiobotocore`) both hit real packages and were rejected.
- `package.vowel-free-name` (weight 30) for a token of 8 or more letters. `httpx2` is six letters and does not match.
- `package.fresh-install-script` (weight 30) when there is an install script, 1–4 versions, a modification in the last 21 days, and the package is not already in the “younger than 7 days” rule (weight 20). The two are not stacked.

npm now requests the abbreviated packument and, if that is truncated, dist-tags plus one version document. When that document has no publish time, a full packument up to 512 KB supplies the time and the maintainer list. Larger documents stay on the abbreviated metadata, so a huge package can still show an unknown publish time. PyPI JSON may be up to 5 MB. That is why the package skip count fell. It is also why `@babel/core` became visible as a false positive and had to be fixed before this table was frozen. Restoring publish time moved one train package under the alert line. The held-out test counts did not change.

## False positives still in the test set

These were not added to the official-domain list. They are the same kind of miss as the train fixes, and patching them would be fitting the test.

| Target | Score | Why |
| --- | ---: | --- |
| `https://cloudflare-dns.com/` | BS 75 | Exact label `cloudflare`, plus a redirect to `one.one`. It is Cloudflare’s DNS name. |
| `https://amazon-adsystem.com/` | BS 60 | Exact label `amazon`. It is Amazon’s ad host. |
| `https://whatsapp.net/` | BS 60 | Exact label `whatsapp`. It is a real WhatsApp domain. |
| `https://wa.me/` | Suspicious 25 | RDAP has no registration for `wa.me`. The domain is real. This is an rdap.org gap. |
| `pip install aiohappyeyeballs` | Suspicious 25 | A flat-square badge in the project text is a long base64 blob. The rule is still right for a script. It is wrong for a README badge. |

## What it misses

Of 154 known-bad URLs scored legit, 135 had **no** risk signal. Thirteen more had only “the final URL is HTTP” (weight 20, under the line). Phishing in this feed mostly lives on a compromised blog, a shortener (`goo.su`, `is.gd`), or a host that is not a lookalike of the brand it impersonates. Age, TLS, and a brand list do not see that. Threat-intel keys were not set; with keys, some of these URLs would be a different check.

Of 104 known-bad packages scored legit, 96 had no risk signal. The names are ordinary or random (`coinme-*`, `mycore-*`, and similar). The malware is in the tarball, which this version does not download. Seven others are younger than 7 days, have an install script, and stop at weight 20, which is under the alert line on purpose so a brand-new honest package is not auto-flagged. One PyPI package (`graphflux`) shows only the OSV id at weight 20.

What a true positive actually was, across both splits, after tuning:

| Package signals on a known-bad flag | Rows |
| --- | ---: |
| `package.not-found` only | 100 |
| `package.security-holding` only | 82 |
| `package.impersonation`, sometimes with another signal | 9 |
| typosquat or vowel-free name | 4 |
| `package.fresh-install-script` | 2 |

URL true positives were an unregistered domain alone (13), a young domain plus a fresh certificate (7), a young domain alone (6), a lookalike alone or together with plain HTTP (5), one unregistered domain that was also plain HTTP, and one “free premium” phrase. That is a thin net.

## Limits that will not move without a different check

- Registry metadata cannot see a hostile `postinstall` body inside a tarball, or a wheel that is malware with a bland name.
- A missing package is scored suspicious. That inflates recall on a malware list whose names have already been unpublished. Read the substantive row.
- A phishing page on a normal-looking host is invisible without a feed or a key.
- Deleted malware repositories cannot be scored. A not-found is not a detection.
- RDAP is incomplete for some real short domains (`wa.me`).
- The official-domain list is still short. Brand infrastructure that was not in the train split will score as a lookalike. The test set shows three of those.
- GitHub without a token does not return stargazers, and a tree or README over 200 KB is skipped.
- No row was executed. A check that runs the code would catch a different set, and would also be a different product.
