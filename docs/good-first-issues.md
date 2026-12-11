# Good first issues

These are scoped so a new contributor can finish one without redesigning the scanner. File them on GitHub with the `good first issue` label when you have permission to open issues. Each one should link the file named below.

1. **More brand domains and country sites.** `src/brands.ts` misses real country hosts (`paypal.de`, `google.com.au`, and similar). A missing official host makes a real site look like a lookalike. Add domains that the company actually uses, with a unit test that the official host is not flagged and a one-edit lookalike still is.

2. **Skip native-addon install scripts.** `node-gyp rebuild` and `node install.js` are common and are not treated as network installs, but other benign rebuild lines still show up as noise. Collect a short allowlist from popular packages and test that a `curl | bash` postinstall is still weight 60.

3. **Homepage follow, one hop, SSRF-safe.** npm metadata includes a `homepage`. Fetch it only when `publicHostStatus` says the host is public, and attach the page heuristics as a child check. Do not follow a second hop.

4. **Lockfile audit (done for GitHub npm lockfiles).** A GitHub check reads dependency names from `package-lock.json` and `npm-shrinkwrap.json` and runs the typosquat check. It does not download tarballs. Still open, and not part of that change: reading `yarn.lock` or `pnpm-lock.yaml`, and reading a lockfile from the working tree when the hook sees `npm ci` or a bare `npm install`.

5. **Registry tarball static scan.** Download an npm tarball or a PyPI sdist into memory, scan text files with the existing rules, and never spawn a process. Cap the download size. Add a fixture, not a live malware sample, to the tests.

6. **More popular package names.** `src/popular.ts` is a hand list. Add names that show up in public typosquat reports, and a test that distance 1 flags while the real name does not.

7. **RDAP and registry cache.** The same domain is resolved again on every run. Cache RDAP and registry JSON on disk for a few hours, keyed by host or package name, and document the cache directory.

8. **Rule: drainer and wallet-connect phrases.** Add a YAML rule, with match and no-match tests, for phrases that tell a visitor to connect a wallet or paste a seed. Keep the weight under 60 unless the phrase is unambiguous. See [CONTRIBUTING.md](../CONTRIBUTING.md).

9. **Evidence-packet templates per host.** `src/report.ts` has one draft. Add short sections for a registrar, npm security, and GitHub malware reports. The packet must still say it was not submitted.

10. **Cursor and VS Code hook parity.** `examples/claude-code-settings.json` covers Claude Code. Add a checked-in example for the Cursor hook format that shells out to `linkvet hook`, and a test that a high-risk `git clone` still returns exit 2.
