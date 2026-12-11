import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { selectFiles, selectLockfiles } from "../src/checks/github.js";
import { extractNpmLockfileNames, findLockfileTyposquats, LOCKFILE_NAME_CAP } from "../src/checks/npm.js";
import { checkLink } from "../src/engine.js";
import { runHook } from "../src/hook.js";
import { githubRouter, testDeps, toUrl, type GithubFixture } from "./helpers.js";

const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz";

describe("npm lockfile names", () => {
  it("reads v1 nested dependency names and ignores resolved tarball URLs", () => {
    const text = JSON.stringify({
      lockfileVersion: 1,
      dependencies: {
        express: {
          version: "4.18.2",
          resolved: "https://registry.npmjs.org/express/-/express-4.18.2.tgz",
          requires: { lodahs: "^1.0.0" },
          dependencies: {
            lodahs: {
              version: "1.0.0",
              resolved: "https://registry.npmjs.org/lodahs/-/lodahs-1.0.0.tgz",
            },
          },
        },
      },
    });
    const parsed = extractNpmLockfileNames(text);
    expect(parsed.error).toBeUndefined();
    expect(parsed.truncated).toBe(false);
    expect(parsed.names).toEqual(["express", "lodahs"]);
    expect(parsed.names.join(" ")).not.toContain("registry.npmjs.org");
  });

  it("reads v2 and v3 package paths, including an alias name, and skips the root package", () => {
    const text = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "app-root" },
        "packages/app": { name: "workspace-app" },
        "node_modules/lodash": {
          version: "1.0.0",
          name: "lodahs",
          resolved: "https://registry.npmjs.org/lodahs/-/lodahs-1.0.0.tgz",
        },
        "node_modules/express": { version: "4.18.2" },
        "node_modules/@types/node": { version: "20.0.0" },
      },
    });
    expect(extractNpmLockfileNames(text).names).toEqual(["lodash", "lodahs", "express", "@types/node"]);
  });

  it("trusts the packages tree when it lists installs, and falls back when it does not", () => {
    const trusted = JSON.stringify({
      lockfileVersion: 2,
      packages: {
        "": { name: "app" },
        "node_modules/express": { version: "4.18.2" },
      },
      dependencies: { lodahs: { version: "9.9.9" } },
    });
    expect(extractNpmLockfileNames(trusted).names).toEqual(["express"]);

    const fallback = JSON.stringify({
      lockfileVersion: 2,
      packages: { "": { name: "app" } },
      dependencies: { lodahs: { version: "1.0.0" } },
    });
    expect(extractNpmLockfileNames(fallback).names).toEqual(["lodahs"]);
  });

  it("skips linked local packages and still reads registry names", () => {
    const packages = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "app" },
        "node_modules/lodahs": { link: true, resolved: "../lodahs" },
        "node_modules/express": { version: "4.18.2" },
      },
    });
    expect(extractNpmLockfileNames(packages).names).toEqual(["express"]);

    const nested = JSON.stringify({
      lockfileVersion: 1,
      dependencies: {
        lodahs: {
          link: true,
          version: "file:../lodahs",
          dependencies: { react: { version: "18.0.0" } },
        },
        express: {
          version: "4.18.2",
          dependencies: {
            "cross-env": { version: "7.0.3" },
          },
        },
      },
    });
    expect(extractNpmLockfileNames(nested).names).toEqual(["express", "react", "cross-env"]);
  });

  it("reads a deeply nested v1 tree without skipping it", () => {
    let inner = "{\"end\":{\"version\":\"1.0.0\"}}";
    for (let index = 0; index < 5000; index += 1) {
      inner = `{"n${index}":{"version":"1.0.0","dependencies":${inner}}}`;
    }
    const text = `{"lockfileVersion":1,"dependencies":{"lodahs":{"version":"1.0.0","dependencies":${inner}}}}`;
    const parsed = extractNpmLockfileNames(text);
    expect(parsed.error).toBeUndefined();
    expect(parsed.names[0]).toBe("lodahs");
    expect(parsed.names).toHaveLength(LOCKFILE_NAME_CAP);
    expect(parsed.truncated).toBe(true);
    expect(parsed.total).toBe(5002);
  });

  it("rejects text that is not a lockfile and caps the name list", () => {
    expect(extractNpmLockfileNames("{")).toMatchObject({ names: [], error: "parse" });
    expect(extractNpmLockfileNames(JSON.stringify({ name: "nope" }))).toMatchObject({ names: [], error: "shape" });
    const names = ["alpha", "beta", "gamma"];
    const text = JSON.stringify({
      lockfileVersion: 1,
      dependencies: Object.fromEntries(names.map((name) => [name, { version: "1.0.0" }])),
    });
    const parsed = extractNpmLockfileNames(text, 2);
    expect(parsed.total).toBe(3);
    expect(parsed.truncated).toBe(true);
    expect(parsed.names).toEqual(["alpha", "beta"]);
    expect(LOCKFILE_NAME_CAP).toBe(5000);
  });
});

describe("lockfile typosquat check", () => {
  it("flags distance 1 and not the real package", () => {
    expect(findLockfileTyposquats(["lodash", "express", "@types/lodash"])).toEqual([]);
    expect(findLockfileTyposquats(["lodahs", "lodahs"])).toEqual([
      { name: "lodahs", popular: "lodash", distance: 1, weight: 50, scored: true },
    ]);
    expect(findLockfileTyposquats(["expresss"])).toEqual([
      { name: "expresss", popular: "express", distance: 1, weight: 50, scored: true },
    ]);
    expect(findLockfileTyposquats(["yazl"])).toEqual([
      { name: "yazl", popular: "yaml", distance: 1, weight: 10, scored: false },
    ]);
    expect(findLockfileTyposquats(["react-domxx"])).toEqual([
      { name: "react-domxx", popular: "react-dom", distance: 2, weight: 10, scored: false },
    ]);
  });

  it("does not score the TypeScript lockfile, and still scores a planted typosquat", () => {
    const names = JSON.parse(readFileSync(new URL("./fixtures/typescript-lock-names.json", import.meta.url), "utf8")) as string[];
    expect(names).toContain("yazl");
    expect(names).toContain("yauzl");
    expect(names.length).toBeGreaterThan(300);

    const real = findLockfileTyposquats(names);
    expect(real.filter((hit) => hit.scored || hit.weight >= 50)).toEqual([]);
    expect(real).toContainEqual({ name: "yazl", popular: "yaml", distance: 1, weight: 10, scored: false });

    const planted = findLockfileTyposquats([...names, "lodahs", "expresss"]);
    const scored = planted.filter((hit) => hit.scored);
    expect(scored.map((hit) => hit.name).sort()).toEqual(["expresss", "lodahs"]);
    expect(scored.every((hit) => hit.weight === 50)).toBe(true);
  });
});

describe("lockfile selection", () => {
  it("keeps lockfiles out of the text sample", () => {
    const selected = selectFiles([
      { path: "package-lock.json", type: "blob", size: 100 },
      { path: "npm-shrinkwrap.json", type: "blob", size: 100 },
      { path: "yarn.lock", type: "blob", size: 100 },
      { path: "src/index.js", type: "blob", size: 20 },
    ]);
    expect(selected.map((file) => file.path)).toEqual(["src/index.js"]);
  });

  it("prefers a shrinkwrap, skips dependency folders, and caps how many files are read", () => {
    const choice = selectLockfiles([
      { path: "node_modules/left-pad/package-lock.json", type: "blob", size: 80 },
      { path: "dist/package-lock.json", type: "blob", size: 80 },
      { path: "yarn.lock", type: "blob", size: 80 },
      { path: "package-lock.json", type: "blob", size: 80 },
      { path: "npm-shrinkwrap.json", type: "blob", size: 80 },
      { path: "a/package-lock.json", type: "blob", size: 80 },
      { path: "b/package-lock.json", type: "blob", size: 80 },
      { path: "a/c/package-lock.json", type: "blob", size: 80 },
      { path: "big/package-lock.json", type: "blob", size: 1_500_001 },
      { path: "exact/package-lock.json", type: "blob", size: 1_500_000 },
    ]);
    expect(choice.selected.map((file) => file.path)).toEqual([
      "npm-shrinkwrap.json",
      "a/package-lock.json",
      "b/package-lock.json",
    ]);
    expect(choice.oversized.map((file) => file.path)).toEqual(["big/package-lock.json"]);
    expect(choice.extraCount).toBe(2);

    const oversized = selectLockfiles([
      { path: "package-lock.json", type: "blob", size: 1_500_001 },
      { path: "npm-shrinkwrap.json", type: "blob", size: 1_500_000 },
    ]);
    expect(oversized.selected.map((file) => file.path)).toEqual(["npm-shrinkwrap.json"]);
    expect(oversized.oversized.map((file) => file.path)).toEqual([]);
    expect(oversized.extraCount).toBe(0);

    const tooBig = selectLockfiles([{ path: "package-lock.json", type: "blob", size: 1_500_001 }]);
    expect(tooBig.selected).toEqual([]);
    expect(tooBig.oversized.map((file) => file.path)).toEqual(["package-lock.json"]);
  });
});

describe("GitHub lockfile audit", () => {
  it("scores a lockfile of real package names as legit and does not download tarballs", async () => {
    const { report, urls } = await check(lockRepo({
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { name: "lock-lib" },
          "node_modules/lodash": { version: "4.17.21", resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz" },
          "node_modules/express": { version: "4.18.2", resolved: "https://registry.npmjs.org/express/-/express-4.18.2.tgz" },
        },
      }),
    }));
    expect(report.verdict).toBe("legit");
    expect(report.risk).toBe(0);
    expect(report.signals.map((signal) => signal.id)).not.toContain("lockfile.typosquat");
    expect(report.evidence.find((item) => item.id === "github.lockfile-audited")).toMatchObject({
      level: "info",
      detail: expect.stringContaining("Checked 2 dependency names in package-lock.json"),
    });
    expect(report.facts.lockfileNamesChecked).toBe(2);
    expect(report.facts.lockfileTyposquats).toBe(0);
    expectNoTarballs(urls);
    expect(urls.some((url) => isRawFile(url, "/package-lock.json"))).toBe(true);
  });

  it("flags a typosquat in package-lock.json once, without scanning the file as text", async () => {
    const { report, urls } = await check(lockRepo({
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { name: "lock-lib" },
          "node_modules/lodash": {
            version: "1.0.0",
            name: "lodahs",
            resolved: "https://registry.npmjs.org/lodahs/-/lodahs-1.0.0.tgz",
            license: `see ${WEBHOOK}`,
          },
          "node_modules/crossenv": { version: "1.0.0" },
        },
      }),
    }));
    expect(report.verdict).toBe("suspicious");
    expect(report.risk).toBe(50);
    const signal = report.signals.find((item) => item.id === "lockfile.typosquat");
    expect(signal?.weight).toBe(50);
    expect(signal?.detail).toContain("lodahs");
    expect(signal?.detail).toContain("lodash");
    expect(signal?.detail).toContain("crossenv");
    expect(signal?.detail).toContain("cross-env");
    expect(signal?.detail).toMatch(/not downloaded/i);
    expect(signal?.url).toBe("https://github.com/acme/lock-lib/blob/main/package-lock.json");
    expect(report.signals.map((item) => item.id)).not.toContain("discord-webhook");
    expect(report.facts.lockfileTyposquats).toBe(2);
    expectNoTarballs(urls);
  });

  it("does not score yazl in the TypeScript lockfile, and still scores a planted typosquat", async () => {
    const names = JSON.parse(readFileSync(new URL("./fixtures/typescript-lock-names.json", import.meta.url), "utf8")) as string[];
    const packages: Record<string, { version: string }> = { "": { version: "1.0.0" } };
    for (const name of names) packages[`node_modules/${name}`] = { version: "1.0.0" };
    const body = JSON.stringify({ lockfileVersion: 3, packages });
    const clean = await check(lockRepo({
      "package.json": JSON.stringify({ name: "typescript", version: "1.0.0" }),
      "package-lock.json": body,
    }));
    expect(clean.report.verdict).toBe("legit");
    expect(clean.report.risk).toBe(0);
    expect(clean.report.signals.filter((signal) => signal.id === "lockfile.typosquat")).toEqual([]);
    const weak = clean.report.evidence.find((item) => item.id === "lockfile.typosquat");
    expect(weak).toMatchObject({ level: "info", weight: 10 });
    expect(weak?.detail).toContain("yazl");
    expect(weak?.detail).toContain("yaml");
    expect(clean.report.facts.lockfileTyposquats).toBe(0);
    expectNoTarballs(clean.urls);

    packages["node_modules/lodahs"] = { version: "1.0.0" };
    packages["node_modules/expresss"] = { version: "1.0.0" };
    const planted = await check(lockRepo({
      "package.json": JSON.stringify({ name: "typescript", version: "1.0.0" }),
      "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages }),
    }));
    const signal = planted.report.signals.find((item) => item.id === "lockfile.typosquat");
    expect(signal).toMatchObject({ level: "risk", weight: 50 });
    expect(signal?.detail).toContain("lodahs");
    expect(signal?.detail).toContain("expresss");
    expect(signal?.detail).not.toContain("yazl");
    expect(planted.report.verdict).toBe("suspicious");
    expect(planted.report.risk).toBe(50);
    expectNoTarballs(planted.urls);
  });

  it("uses npm-shrinkwrap.json when both lockfiles are present", async () => {
    const { report, urls } = await check(lockRepo({
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { name: "lock-lib" }, "node_modules/lodahs": { version: "1.0.0" } },
      }),
      "npm-shrinkwrap.json": JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { name: "lock-lib" }, "node_modules/lodash": { version: "4.17.21" } },
      }),
    }));
    expect(report.signals.map((signal) => signal.id)).not.toContain("lockfile.typosquat");
    expect(report.evidence.find((item) => item.id === "github.lockfile-audited")?.detail).toContain("npm-shrinkwrap.json");
    expect(urls.filter((url) => isRawFile(url, "/package-lock.json"))).toEqual([]);
    expect(urls.some((url) => isRawFile(url, "/npm-shrinkwrap.json"))).toBe(true);
    expectNoTarballs(urls);
  });

  it("says when the lockfile is missing, unreadable as JSON, or over the size cap", async () => {
    const missing = await check(lockRepo({
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
    }));
    expect(missing.report.notes.join("\n")).toMatch(/no package-lock\.json or npm-shrinkwrap\.json/);
    expect(missing.report.facts.lockfileNamesChecked).toBeUndefined();

    const malformed = await check(lockRepo({
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
      "package-lock.json": "{",
    }));
    expect(malformed.report.verdict).toBe("legit");
    expect(malformed.report.notes.join("\n")).toMatch(/package-lock\.json could not be parsed/);

    const shaped = await check(lockRepo({
      "package-lock.json": JSON.stringify({ name: "nope" }),
    }));
    expect(shaped.report.notes.join("\n")).toMatch(/package-lock\.json is not an npm lockfile/);

    const oversized = await check(lockRepo({}, [{ path: "package-lock.json", size: 1_600_000 }]));
    expect(oversized.report.notes.join("\n")).toMatch(/package-lock\.json is larger than 1\.5 MB/);
    expect(oversized.urls.some((url) => isRawFile(url, "/package-lock.json"))).toBe(false);

    const missingFile = await check(lockRepo({}, [{ path: "package-lock.json", size: 100 }]));
    expect(missingFile.report.notes.join("\n")).toMatch(/package-lock\.json could not be read/);
    expect(missingFile.report.facts.lockfileNamesChecked).toBeUndefined();
  });

  it("leaves deeper lockfiles unread and says so", async () => {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
      "package-lock.json": lockfileBody("lodash"),
      "a/package-lock.json": lockfileBody("express"),
      "b/package-lock.json": lockfileBody("react"),
      "a/c/package-lock.json": lockfileBody("lodahs"),
    };
    const { report, urls } = await check(lockRepo(files));
    expect(report.signals.map((signal) => signal.id)).not.toContain("lockfile.typosquat");
    expect(report.notes.join("\n")).toMatch(/1 more package lockfile was not checked/);
    expect(urls.some((url) => isRawFile(url, "/a/c/package-lock.json"))).toBe(false);
    expect(report.facts.lockfileTyposquats).toBe(0);
  });

  it("checks only the first 5000 names in a huge lockfile", async () => {
    const packages: Record<string, { version: string }> = { "": { version: "1.0.0" } };
    for (let index = 0; index < LOCKFILE_NAME_CAP + 1; index += 1) {
      const name = index === LOCKFILE_NAME_CAP ? "lodahs" : `zznotapkg${String(index).padStart(4, "0")}`;
      packages[`node_modules/${name}`] = { version: "1.0.0" };
    }
    const { report } = await check(lockRepo({
      "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages }),
    }));
    expect(report.facts.lockfileNamesChecked).toBe(LOCKFILE_NAME_CAP);
    expect(report.notes.join("\n")).toMatch(/Checked the first 5000/);
    expect(report.signals.map((signal) => signal.id)).not.toContain("lockfile.typosquat");
  });
});

describe("hook and local installs", () => {
  it("warns on git clone when the repo lockfile has a typosquat, and blocks at the suspicious threshold", async () => {
    const fixture = lockRepo({
      "package.json": JSON.stringify({ name: "lock-lib", version: "1.0.0" }),
      "package-lock.json": lockfileBody("lodahs"),
    });
    const warned = await runClone(fixture, "high");
    expect(warned.code).toBe(0);
    expect(warned.stderr).toContain("suspicious");
    expect(warned.stderr).toContain("lockfile.typosquat");
    expect(warned.stderr).toContain("status: WARN");
    expect(warned.stdout).toContain("systemMessage");

    const blocked = await runClone(fixture, "suspicious");
    expect(blocked.code).toBe(2);
    expect(blocked.stderr).toContain("blocked a suspicious target");
    expect(blocked.stderr).toContain("lockfile.typosquat");
  });

  it("still ignores npm ci and a bare npm install, because the hook does not read a local lockfile", async () => {
    let fetched = false;
    const deps = testDeps({
      fetch: async () => {
        fetched = true;
        throw new Error("local install was fetched");
      },
    });
    for (const command of ["npm ci", "npm install"]) {
      let stderr = "";
      const code = await runHook(JSON.stringify({ tool_input: { command } }), {
        env: {},
        policy: { mode: "enforce", block: "suspicious" },
        deps,
        stdout: () => undefined,
        stderr: (chunk) => {
          stderr += chunk;
        },
      });
      expect(code, command).toBe(0);
      expect(stderr, command).toBe("");
    }
    expect(fetched).toBe(false);
  });
});

function lockfileBody(name: string): string {
  return JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "lock-lib" },
      [`node_modules/${name}`]: { version: "1.0.0" },
    },
  });
}

function lockRepo(
  files: Record<string, string>,
  treeExtra: { path: string; size?: number }[] = [],
): GithubFixture {
  const extraByPath = new Map(treeExtra.map((entry) => [entry.path, entry]));
  const paths = new Set([...Object.keys(files), ...treeExtra.map((entry) => entry.path)]);
  return {
    repo: {
      full_name: "acme/lock-lib",
      html_url: "https://github.com/acme/lock-lib",
      description: "A small library.",
      created_at: "2018-01-15T00:00:00Z",
      stargazers_count: 8400,
      forks_count: 120,
      fork: false,
      default_branch: "main",
    },
    user: { login: "acme", created_at: "2014-06-01T00:00:00Z", html_url: "https://github.com/acme", public_repos: 40, followers: 500 },
    readmeText: "# lock-lib\n\nA small library.\n",
    readmeHtmlUrl: "https://github.com/acme/lock-lib/blob/main/README.md",
    tree: [...paths].map((path) => ({
      path,
      type: "blob",
      size: extraByPath.get(path)?.size ?? files[path]?.length ?? 10,
    })),
    stargazers: Array.from({ length: 10 }, (_, index) => ({
      login: `user${index}`,
      created_at: "2017-05-01T00:00:00Z",
      public_repos: 12,
      followers: 8,
    })),
    contributors: [
      { login: "acme", contributions: 100 },
      { login: "other", contributions: 20 },
    ],
    releases: [],
    rawFiles: { ...files },
  };
}

async function check(fixture: GithubFixture): Promise<{ report: Awaited<ReturnType<typeof checkLink>>; urls: string[] }> {
  const urls: string[] = [];
  const inner = githubRouter(fixture);
  const report = await checkLink("https://github.com/acme/lock-lib", testDeps({
    fetch: async (input, init) => {
      urls.push(toUrl(input).href);
      return inner(input, init);
    },
  }));
  return { report, urls };
}

function isRawFile(url: string, suffix: string): boolean {
  const parsed = new URL(url);
  return parsed.hostname === "raw.githubusercontent.com" && parsed.pathname.endsWith(suffix);
}

function expectNoTarballs(urls: string[]): void {
  const fetched = urls.filter((url) => {
    const parsed = new URL(url);
    return parsed.hostname === "registry.npmjs.org" || parsed.pathname.endsWith(".tgz");
  });
  expect(fetched).toEqual([]);
}

async function runClone(fixture: GithubFixture, block: "high" | "suspicious"): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runHook(JSON.stringify({ tool_input: { command: "git clone https://github.com/acme/lock-lib.git" } }), {
    env: {},
    policy: { mode: "advisory", block },
    deps: testDeps({ fetch: githubRouter(fixture) }),
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { code, stdout, stderr };
}
