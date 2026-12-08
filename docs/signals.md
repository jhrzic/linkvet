# Signals

Risk weights add up and are capped at 100.

| Score | JSON `verdict` | Conclusion when coverage is complete | CLI verdict line |
| --- | --- | --- | --- |
| 0 | `legit` | `pass` | No risk signals found (risk 0/100) |
| 1–24 | `legit` | `pass` | Legit (risk …/100) |
| 25–59 | `suspicious` | `caution` | Suspicious (risk …/100) |
| 60–100 | `high` | `block` | BS (risk …/100) |

Incomplete coverage with a legit-band score uses conclusion `inconclusive` and the line `Inconclusive (coverage incomplete, risk …/100)`. The JSON `verdict` stays `legit`. High and suspicious scores stay `block` and `caution`. See [report.md](report.md).

Info rows are shown and do not add weight. The same id is counted once per check after evidence is merged.

## Builtin

| Id | What it means |
| --- | --- |
| `install-script.network` | `install`, `preinstall`, or `postinstall` downloads something or opens a shell |
| `install.curl-pipe` | The command is `curl` or `wget` piped to a shell. The script text is fetched and not run |
| `package.typosquat` | The package name is one or two edits from a popular package. An old package with many versions gets a smaller weight |
| `package.impersonation` | The last name segment, or a glued suffix, is a popular package |
| `package.vowel-free-name` | A token of 8+ letters has no vowels |
| `package.fresh-install-script` | A package with a handful of versions was modified in the last 21 days and runs install code |
| `package.not-found` | The registry has no project with that name |
| `package.security-holding` | npm replaced the name with a `*-security` placeholder |
| `package.deprecated` | npm marked the version deprecated (info) |
| `pypi.yanked` | The PyPI release is yanked |
| `pypi.known-vulnerabilities` | PyPI lists a known vulnerability |
| `github.fork-install-drift` | A fork of a popular repo changed install scripts |
| `github.binary-in-tree` | Executables or script files are committed |
| `github.release-asset` | A young repo or a suspicious name has a binary release asset |
| `github.fake-stargazers` | A sample of stargazers looks young or empty |
| `github.star-growth` | A repo younger than 60 days gained stars very quickly |
| `github.new-owner-popular` | A new account, almost no contributors, and a lot of stars |
| `code.hex-obfuscation` | A sampled file is dense with hex escapes |
| `code.function-constructor` | `new Function` sits next to decoded or hex text |
| `url.lookalike` | The hostname folds into a known brand |
| `url.punycode` | The hostname is punycode |
| `url.private-host` | The host is private, loopback, or link-local. It is not fetched |
| `url.raw-ip` | The host is a raw IP address |
| `url.cross-domain-redirect` | The final host is a different registrable domain |
| `url.unregistered-domain` | RDAP says the domain is not registered |
| `url.young-domain` | RDAP creation date is under 30 days |
| `url.domain-age` | RDAP returned a creation date (info when the domain is older) |
| `url.tls-invalid` | The certificate did not validate |
| `url.fresh-certificate` | A new certificate on a young domain |
| `url.embedded-credentials` | The pasted URL contained a username or password |
| `intel.virustotal` | VirusTotal already knows the URL |
| `intel.webrisk` | Google Web Risk returned a threat |
| `intel.urlscan` | A public URLScan result exists. LinkVet does not submit scans |

`github.overview`, `github.owner`, `github.files-sampled`, `npm.overview`, `pypi.overview`, `url.tls`, and `social.metadata` are informational.

## Rules

The files in [`rules/`](../rules/) add the pattern signals: Discord and Telegram webhooks, obfuscated `eval`, long base64, wallet seed phrasing, scareware, guaranteed returns, urgency, crack and free-premium readmes, password zips, workflow secret exfiltration, ephemeral callback hosts, young high-star repos, brand-new packages with install scripts, insecure final URLs, and long redirect chains.

Add a new pattern by copying a rule. See [CONTRIBUTING.md](../CONTRIBUTING.md).
