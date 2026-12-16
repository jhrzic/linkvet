# Package-manager adapters (design, not implemented)

Status: design for after v0.2.0-beta.1. Nothing here ships yet. Until an adapter exists, an install through a package manager LinkVet does not support is `NOT_COVERED`: blocked in strict mode, asked about in advisory mode, reported in audit mode. See [SECURITY-LIMITATIONS.md](SECURITY-LIMITATIONS.md).

## Goal

Let Homebrew, APT and later managers get real checks (metadata, provenance, dependencies, known vulnerabilities) without touching the enforcement engine. The engine keeps deciding allow, ask or block from a scan status; an adapter only turns a command into targets and targets into evidence.

## Where it plugs in

Today `classifyCommand()` in `src/hook-policy.ts` returns `targets` (screenable) and `uncovered` (recognised, not screenable), and `checkLink()` in `src/engine.ts` scores targets with `src/checks/*`. An adapter adds one step: before a segment is marked uncovered, each registered adapter may claim it and return targets. A claimed target is checked by that adapter and produces a normal `Report`, so `verdictAction()` and every mode work unchanged.

```ts
/** One package manager, such as "brew" or "apt". */
export interface PackageManagerAdapter {
  /** Stable id used in reports and rules, such as "brew". */
  readonly id: string;
  /** Command words this adapter handles after wrappers are stripped, such as ["brew"] or ["apt", "apt-get"]. */
  readonly commands: readonly string[];

  /**
   * Parse one shell segment (wrappers already stripped). Return null when the
   * segment is not an install for this manager (`brew info`, `apt-get update`).
   * Return { packages: [] } with `unsupported` set when it is an install the
   * adapter cannot read (for example `apt-get install ./local.deb`): it stays NOT_COVERED.
   */
  parseInstall(words: readonly string[]): AdapterInstall | null;

  /** Gather evidence for one package. Network goes through deps.fetch only, so tests stay offline. */
  inspect(pkg: AdapterPackage, deps: Deps, signal: AbortSignal): Promise<AdapterEvidence>;
}

export interface AdapterInstall {
  packages: AdapterPackage[];
  /** Why part of the command cannot be checked; any entry keeps the segment NOT_COVERED. */
  unsupported?: string[];
}

export interface AdapterPackage {
  name: string;
  /** Tap, repository, PPA or registry the manager would use, when the command says. */
  source?: string;
  version?: string;
}

export interface AdapterEvidence {
  /** Same EvidenceItem shape (src/types.ts) the existing checks return; score.ts weighs it. */
  evidence: EvidenceItem[];
  /** True only if every required lookup finished. False makes the target SCAN_FAILED, never clean. */
  complete: boolean;
  /** Plain-English limits, copied into the report. */
  limitations: string[];
}
```

Rules that keep strict mode honest:

1. An adapter can only add targets. It never removes a segment from `uncovered` unless it returns at least one package and no `unsupported` entry.
2. `complete: false`, a thrown error, or the shared deadline running out gives `SCAN_FAILED`, which strict blocks. A missing lookup is never scored as clean.
3. Adapters get the same `Deps`, abort signal and deadline as every other check.
4. Numeric signals stay in code; pattern signals can be YAML rules with `applies_to: [<adapter id>]`.

## First adapters

| Adapter | Metadata | Provenance | Dependencies | Vulnerabilities |
| --- | --- | --- | --- | --- |
| Homebrew (`brew install`, `brew install --cask`) | formulae.brew.sh JSON API: homepage, license, version, install counts | Core or cask tap vs third-party tap (`user/tap/formula`); third-party taps are a signal | `dependencies` from the same API | OSV for the upstream project where it can be mapped; otherwise noted as a limitation |
| APT (`apt`, `apt-get`, `aptitude`) | Package name and distribution only; there is no single public index for every source | Unresolved for ordinary installs: the hook does not read `sources.list`, so it cannot tell the official archive from an added PPA. Only explicit repository flags or source URLs in the command are recorded | Not resolved; listed as a limitation | Debian or Ubuntu security trackers, or OSV ecosystems `Debian` and `Ubuntu` |

APT installs from a local `.deb`, a URL, or a newly added repository in the same command stay `NOT_COVERED`.

## Tests an adapter must ship

- A row for each install shape in `test/coverage-matrix.test.ts`, including wrappers (`sudo`, `env`, options before the verb) and non-installs (`brew info`, `apt-get update`).
- Offline fixtures through `Deps`, including a lookup that fails and one that hangs past the deadline, each asserting `SCAN_FAILED` in strict mode.
- An assertion that a partial lookup is never `CLEAN_NO_SIGNALS`.
