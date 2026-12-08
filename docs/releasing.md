# Releasing

Versions follow semantic versioning. Unreleased notes go at the top of [CHANGELOG.md](../CHANGELOG.md).

`v0.1.0-beta.1` was tagged and released as a GitHub pre-release on 3 December 2026. It is not published to npm. The next prepared version is `0.2.0-beta.1` (see [claude-integration/RELEASE.md](claude-integration/RELEASE.md)). Cut a tag from the changelog only when a release is actually going out.

The package name and the GitHub repository name are still easy to change: edit [`brand.json`](../brand.json) and the `name` / `bin` fields in `package.json` together. A release under a name should wait until that pair is the name you want on npm.

## Tag

```bash
git tag -a v0.2.0-beta.1 -m "LinkVet 0.2.0-beta.1"
git push origin v0.2.0-beta.1
```

Publish the GitHub release from that tag with the changelog section as the notes.

## npm provenance

`.github/workflows/publish.yml` publishes to npm with `--provenance` when it is run. It needs the `NPM_TOKEN` repository secret and GitHub's `id-token: write` permission, which the workflow already requests. The workflow checks that the typed confirmation matches `package.json` `name` before it publishes.

Do not publish from a laptop with a copied token. The Actions run is the path that records provenance.
