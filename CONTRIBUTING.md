# Contributing to LinkVet

LinkVet stays useful if people who have seen a new scam can add a detection without shipping a release of the scanner itself. The rules in [`rules/`](rules/) are YAML. `npm test` runs every rule's examples with no network.

The product name lives in [`brand.json`](brand.json) (`name`, `displayName`, `repository`) and in `package.json` `name` and `bin`. Runtime strings read `brand.json`. Do not hardcode a different name under `src/`.

## Your first pull request

A first review reply comes within 24 hours.

1. **Claim an issue.** Comment on the issue to claim it. A maintainer then assigns it to you. Start from a [good first issue](https://github.com/jhrzic/linkvet/labels/good%20first%20issue), or from the ideas in [docs/good-first-issues.md](docs/good-first-issues.md). Comment before you start so two people do not write the same change.
2. **Set up.** You need Node.js 20 or newer and git.

   ```bash
   git clone https://github.com/jhrzic/linkvet.git
   cd linkvet
   npm ci
   ```

3. **Run the tests.**

   ```bash
   npm test
   ```

   `npm test` is offline. It runs every rule's examples. `npm run lint` checks the TypeScript. The rest of the local loop is in [Development setup](#development-setup).

4. **Add a rule with a test.** Copy [`rules/ephemeral-callback-host.yaml`](rules/ephemeral-callback-host.yaml) to a new file. Set `id` and `signal` to the same new id. Add at least two entries under `tests`: one `expect: match` and one `expect: no_match`. Run `npm test` and fix the rule until those examples pass. Then run `npm run build:plugin` and commit the copy it writes under `plugins/linkvet/server/rules/`. CI fails if that copy is missing. The field list is in [Write your first rule in 10 minutes](#write-your-first-rule-in-10-minutes).
5. **Open the pull request** with the YAML file and that generated copy. The rest of the checklist is in [Pull requests](#pull-requests).

## Write your first rule in 10 minutes

1. Copy [`rules/ephemeral-callback-host.yaml`](rules/ephemeral-callback-host.yaml) to `rules/your-rule-id.yaml`.
2. Change `id` and `signal` to the same new id. Use lowercase words and dashes.
3. Write one sentence in `description`. Say what the reader should do.
4. Set `applies_to` to the target kinds this text can appear in: `github`, `url`, `npm`, `pypi`, `install`, `social`.
5. Set `weight` from 0 to 100. A single signal at 60 or more is a **BS** verdict on its own. Prefer 20–40 unless the pattern is almost never legitimate.
6. Match a field in `when`. `corpus` is the usual choice. It joins the readme, description, page text, file samples, and install scripts. Flags are only `i`, `m`, and `s`. Node does not accept a JavaScript inline `(?i)` group.
7. Add at least two `tests`: one `expect: match` and one `expect: no_match`. Use a short fake snippet. Do not paste a live credential, a real webhook token, or a working payload.
8. Run `npm test`. Fix the rule until its tests pass.
9. Run `npm run build:plugin` and commit the copy it writes under `plugins/linkvet/server/rules/`. CI fails if that copy does not match `rules/`.

A rule file looks like this:

```yaml
id: page-wire-transfer-only
signal: page-wire-transfer-only
description: The page demands payment by wire or gift card
applies_to: [url, social]
weight: 40
evidence: The page asks for a wire transfer or a gift card.
when:
  regex:
    field: corpus
    pattern: 'wire transfer only|gift cards? only'
    flags: i
tests:
  - name: gift card demand
    texts:
      pageText: "Pay with gift cards only. Your account is locked."
    expect: match
  - name: ordinary checkout
    texts:
      pageText: "Pay with a credit card or a bank debit."
    expect: no_match
```

Open a pull request with the YAML file and the generated copy under `plugins/linkvet/server/rules/`. Add a README line only if the signal list needs one. That is a complete contribution.

## What belongs in YAML, and what stays in code

Pattern detections live in YAML so a new phrase does not require a TypeScript change. Numeric and named evidence stays in code, because the sentence has to include a number or a brand: repository age, star sample, lookalike brand, typosquat distance, TLS, RDAP dates, fork drift, and threat-intel hits. Do not add a YAML rule that repeats a builtin signal for the same fact. The score would count it twice.

## Social providers

Public metadata only. A provider implements `SocialProvider` and calls `registerSocialProvider`. It may fetch an oEmbed or other public document. It must not log in, create an account, follow, comment, or read private messages. Instagram has no public oEmbed that this project can use without a token, so the built-in provider only reads URLs that are already in the pasted link.

## Development setup

You need Node.js 20 or newer and git. Nothing else is required for the tests.

```bash
git clone https://github.com/jhrzic/linkvet.git
cd linkvet
npm ci
npm run lint
npm run typecheck
npm test
npm run build
node dist/cli.js --help
node dist/cli.js "npm install lodash"
```

- `npm test` is offline. Tests inject network through `Deps` (`src/deps.ts`); do not add a test that fetches.
- `npm run test:privileged` runs the SSRF tests that add addresses to the loopback interface. They need root network privileges, so they fail in most containers and sandboxes. GitHub CI runs them; you can skip them locally.
- `npm link` puts your checkout's `linkvet` on your PATH, so the hook examples below use your build.
- A `GITHUB_TOKEN` (any token with public read access) makes GitHub checks reliable. Without one, GitHub may refuse some requests and the check reports a failure rather than a verdict.
- To see fresh registry data while you work, turn the lookup cache off for the shell: `export LINKVET_CACHE_DIR=`.
- If you change anything under `src/`, or add, edit, rename, or delete a file in `rules/`, run `npm run build:plugin` and commit the regenerated `plugins/linkvet/server/` files. CI fails if the plugin bundle does not match.

## Run the shell hook locally

The hook reads one JSON object on stdin, the same shape Claude Code sends to a `PreToolUse` hook. Exit 0 allows the command; exit 2 blocks it and the reason is on stderr. You can drive it by hand:

```bash
npm run build

# A typosquat: blocked, exit 2
echo '{"tool_name":"Bash","tool_input":{"command":"npm install lodahs"}}' | node dist/cli.js hook; echo "exit $?"

# The real package: allowed, exit 0, no output
echo '{"tool_name":"Bash","tool_input":{"command":"npm install lodash"}}' | node dist/cli.js hook; echo "exit $?"

# The same check in enforce mode, blocking at "suspicious"
echo '{"tool_name":"Bash","tool_input":{"command":"pip install reqeusts"}}' | node dist/cli.js hook --mode enforce --block suspicious; echo "exit $?"
```

The last line of stderr is `linkvet status: ...` (`HIGH_RISK`, `WARN`, `SCAN_FAILED`, `NOT_COVERED`, and so on). [docs/claude-integration/SECURITY-LIMITATIONS.md](docs/claude-integration/SECURITY-LIMITATIONS.md) explains each status and mode.

To try it inside Claude Code with your build:

- **As a settings hook.** Run `npm link`, then copy the `hooks` block from [`examples/claude-code-settings.json`](examples/claude-code-settings.json) into `.claude/settings.json` in a scratch project. Start `claude` there and ask it to install a package.
- **As the plugin.** Run `npm run build:plugin`, then add your checkout as a marketplace and install from it, preferably with a throwaway config so your normal setup is untouched:

  ```bash
  export CLAUDE_CONFIG_DIR="$(mktemp -d)"
  claude plugin marketplace add "$PWD"
  claude plugin install linkvet@linkvet
  ```

  [`docs/claude-integration/validate-live.sh`](docs/claude-integration/validate-live.sh) is the full scripted version of this, used for release evidence.

## Add a bypass test case

If you find a command that runs or fetches code and the hook does not screen it, that is a bypass. Report anything that lets a malicious target through in enforce mode privately first, as [SECURITY.md](SECURITY.md) describes. Once it is safe to discuss, add it to the regression matrix:

1. Open [`test/coverage-rows.ts`](test/coverage-rows.ts). Each row is `{ group, command, expected }`. `test/contract.test.ts` and `test/mutation.test.ts` use the same rows.
2. Add a row in the group that fits (`direct`, `wrapper`, `pipe`, `substitution`, `encoded`, `indirect`, and so on). Use a harmless target such as `lodash`, `requests`, or `https://example.com/install.sh`. The test never fetches anything.
3. Set `expected` to what the hook *should* do:
   - `screened`: LinkVet extracts the target and checks it.
   - `not_covered`: LinkVet recognises an install it cannot screen. Advisory mode warns; enforce mode blocks.
   - `ignored`: not an install. If the command does run or fetch code and you are not fixing it in this PR, keep `ignored` and add `gap: "<one-line reason>"`, then add the same command to the "Known gaps" list in [SECURITY-LIMITATIONS.md](docs/claude-integration/SECURITY-LIMITATIONS.md). The number of gaps is fixed by `GAP_BUDGET` in the same file as the rows. Lower it when you close one.
4. Run only the matrix while you work:

   ```bash
   npx vitest run test/coverage-matrix.test.ts
   npx vitest run test/coverage-matrix.test.ts -t "base64"   # filter by name
   ```

5. If you also fix the classifier (`src/hook-policy.ts`, `src/shell.ts`), run the full `npm test`, then `npm run build:plugin`, and add a line under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md).

Example row:

```ts
{ group: "wrapper", command: "doas npm install lodash", expected: "not_covered" },
```

On 9 December 2026 `classifyCommand` returned `not_covered` for this command, so the row passes. Always run the matrix to confirm your expected value before you commit it.

## Pull requests

A first review reply comes within 24 hours.

- Keep the diff about one change.
- Tests cover the behavior you touched. New rules carry their own `tests` block.
- Do not add a dependency that executes or unpacks the target.
- Do not commit API keys, evidence packets, or `linkvet-reports/`.

## Good first issues

Ideas that are scoped for a first contribution are listed in [docs/good-first-issues.md](docs/good-first-issues.md). Comment on an issue to claim it. A maintainer then assigns it to you. Do that before you start, so two people do not write the same rule.

## Branch protection

See [docs/branch-protection.md](docs/branch-protection.md).
