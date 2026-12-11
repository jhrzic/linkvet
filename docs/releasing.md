# Releasing

Versions follow semantic versioning. Unreleased notes go at the top of [CHANGELOG.md](../CHANGELOG.md).

`v0.1.0-beta.1` was tagged and released as a GitHub pre-release on 3 December 2026 and was not published to npm. `linkvet@0.2.0-beta.1` was published to npm on 9 December 2026 from commit `5fa068d` (tag `v0.2.0-beta.1`) with the `NPM_TOKEN` secret, before the move to Trusted Publishing. Cut a tag from the changelog only when a release is actually going out.

The package name and the GitHub repository name are still easy to change: edit [`brand.json`](../brand.json) and the `name` / `bin` fields in `package.json` together. A release under a name should wait until that pair is the name you want on npm.

## Tag

```bash
git tag -a v0.2.0-beta.1 -m "LinkVet 0.2.0-beta.1"
git push origin v0.2.0-beta.1
```

Publish the GitHub release from that tag with the changelog section as the notes.

## npm publish (Trusted Publishing)

`.github/workflows/publish.yml` publishes to npm with GitHub Actions OIDC ("Trusted Publishing"). It uses no npm token: npm exchanges the run's OIDC token for a short-lived publish credential, and records provenance. The workflow still passes `--provenance` and publishes under the `beta` dist-tag.

### One-time setup on npmjs.com

On npmjs.com, open the `linkvet` package, then **Settings**, then **Trusted Publisher**, and choose **GitHub Actions**. Enter exactly:

| Field | Value |
| --- | --- |
| Organization or user | `jhrzic` |
| Repository | `linkvet` |
| Workflow filename | `publish.yml` |
| Environment name | leave empty |

The values are case-sensitive and must match `repository.url` in `package.json` (`git+https://github.com/jhrzic/linkvet.git`). A connection cannot be edited; delete and recreate it to change a field. npm says a newly created trusted publisher must complete its first successful publish within 2 days, so set it up close to the next release.

Leave the `NPM_TOKEN` repository secret in place until a release has gone out through OIDC. After that, revoke the token on npmjs.com, delete the secret, and consider setting **Publishing access** to "Require two-factor authentication and disallow tokens" (this does not affect trusted publishers).

### What the workflow requires

- A GitHub-hosted runner (npm does not accept OIDC from self-hosted runners).
- Node 22.14.0 or later and npm 11.5.1 or later. The workflow installs a pinned npm 11 on Node 22 and refuses to continue if either is older.
- `id-token: write` on the publish job only. The workflow has two jobs: `build` checks the tag, runs `npm ci`, the tests and the build, and packs the tarball, with no OIDC permission. `publish` downloads that tarball and runs `npm publish ./pack/<tarball> --ignore-scripts`, so no project code runs while npm's credential can be minted.
- No `registry-url` in `setup-node`: that input exports a placeholder `NODE_AUTH_TOKEN`, which can stop npm from using OIDC.

### Where the publish credential can be requested

GitHub gives the OIDC request token (`ACTIONS_ID_TOKEN_REQUEST_URL` / `_TOKEN`) to every step of a job that has `id-token: write`, and any step there could exchange it with npm. So only the `publish` job has that permission, and it runs only:

- `actions/setup-node` and `actions/download-artifact`, pinned by commit SHA;
- `npm install -g --ignore-scripts npm@11.21.3` (an exact npm version, with no install scripts);
- the workflow's own inline checks;
- `npm publish ./pack/<tarball> --provenance --access public --tag beta --ignore-scripts` with `NPM_CONFIG_IGNORE_SCRIPTS=true`.

It does not check out the repository, so the project's `.npmrc`, dependencies, tests and build code are not there. The tarball does contain `package/package.json`, including its `scripts` entries; `--ignore-scripts` stops npm from running any of them (`prepublishOnly`, `prepack`, `prepare`, `publish`, `postpublish`) but does not remove them from the package. Before publishing, the job checks that the tarball is the only file it received, that its SHA-256 matches the hash the build job recorded, that its `package.json` name and version match the confirmation and the tag, and that `publishConfig.registry` (if present) is the public npm registry. The path starts with `./` because npm reads `pack/<file>` as a GitHub `owner/repo` spec.

Exposure that remains:

- Code in the `build` job (dev dependencies installed by `npm ci`, tests, the TypeScript build) can change what goes into the tarball. It cannot publish, but what it packs is what gets published. The lockfile and `npm ci` are the control here, as in any build.
- The pinned actions, the npm CLI from the registry, and the runner image run in the `publish` job. They are trusted like any publish toolchain.
- Anyone who can push an annotated `v*` tag to a commit on `main` and start the workflow as the repository owner can publish. A tag ruleset (below) narrows who can create tags.
- Until the `NPM_TOKEN` secret is deleted and npm is set to disallow tokens, that token is a second way to publish. It is not referenced by any workflow.

### Guards before anything is built

The workflow is started by hand and stops, before tests or `npm publish`, unless all of these hold:

- It was started by the repository owner.
- It was started from a tag (not a branch) named `vMAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCH-prerelease`.
- The tag is annotated (`git tag -a`) and points at the commit the run checked out.
- That commit is on `main`.
- The tag matches `v` + `package.json` `version`, and the typed confirmation matches `package.json` `name`.

For more protection, add a tag ruleset in GitHub (Settings, Rules, Rulesets, target tags `v*`) that restricts who can create, update, or delete release tags.

### Running a release

1. Merge the release PR, then tag the merge commit on `main` as shown above and push the tag.
2. In Actions, open **Publish**, choose **Run workflow**, set "Use workflow from" to the tag (for example `v0.3.0-beta.1`), and type `linkvet`.
3. Check the run log, then `npm view linkvet dist-tags` and the provenance badge on npmjs.com.
4. Download the `sbom` artifact from the run, and the `npm-tarball` artifact if it is still there (otherwise take the tarball from npm). `sbom.cdx.json` is a CycloneDX SBOM of the runtime dependencies (`npm sbom --omit dev`, from the same `package-lock.json` and `npm ci` as the tarball). The run summary lists the SHA-256 of the tarball and of the SBOM. Attach both to the GitHub release for the tag. The SBOM is not inside the npm package. The `sbom` artifact expires after 90 days and the `npm-tarball` artifact after 7, so attach them before then.

### `latest` dist-tag for the first publish

npm assigns `latest` to the first version of a new package, even when `--tag beta` is passed. So `npm install linkvet` currently installs `0.2.0-beta.1`, and `latest` and `beta` both point to it. That is expected and needs no fix before a stable release.

The workflow always publishes with `--tag beta`, so a stable release needs a workflow change first (drop `--tag beta` for non-prerelease versions), or run `npm dist-tag add linkvet@<version> latest` from an authorized account after publishing.

Do not publish from a laptop with a copied token. The Actions run is the path that records provenance.
