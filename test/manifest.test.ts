import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runHook } from "../src/hook.js";
import { MAX_FLAGGED_NAMES, MAX_MANIFEST_BYTES, manifestInstalls, scanManifests } from "../src/manifest.js";
import { jsonResponse, testDeps, toUrl } from "./helpers.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "manifest-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, content: unknown): string {
  const full = path.join(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content));
  return full;
}

const scan = (command: string, cwd = root) => scanManifests(manifestInstalls(command, cwd));
const targets = (command: string, cwd = root) => scan(command, cwd).targets.map((entry) => entry.target);
const TYPO = { dependencies: { lodahs: "^1.0.0", express: "^4.0.0" } };

describe("which commands install from a dependency file", () => {
  const flagged = [
    "npm install", "npm i", "npm ci", "npm clean-install", "npm update", "npm install --omit=dev",
    "npm --loglevel silent install", "pnpm install", "pnpm i --frozen-lockfile", "yarn", "yarn install", "yarn --frozen-lockfile", "bun install",
    "sudo npm ci", "CI=1 npm ci", "/usr/bin/npm ci", "npm ci && npm test", "npm ci 2>&1 | tail -5", "(npm ci)", "bash -c 'npm ci'", "npm \\\n  ci", "# don't wait\nnpm ci",
    // npm installs the rest of the project too when it adds one package.
    "npm install express",
  ];
  for (const command of flagged) {
    it(`reads package.json for: ${command}`, () => {
      write("package.json", TYPO);
      expect(targets(command)).toEqual(["npm install lodahs"]);
    });
  }

  const ignored = ["npm test", "npm run install", "npm install -g express", "npm install --global express", "npm --location global install express", "npm install --location=global express", "npm ls", "yarn test", "yarn --version", "echo npm ci", "pip list", "pip install requests", "git status"];
  for (const command of ignored) {
    it(`reads nothing for: ${command}`, () => {
      write("package.json", TYPO);
      write("requirements.txt", "reqeusts\n");
      expect(scan(command)).toEqual({ targets: [], unscreened: [], failures: [] });
    });
  }

  it("follows cd, subshells and the project-folder options", () => {
    write("app/package.json", TYPO);
    for (const command of [
      "cd app && npm ci", "(cd app && npm ci)", `cd ${root}/app; npm ci`, "npm --prefix app ci", "npm ci --prefix=app",
      "npm -C app ci", "pnpm --dir app install", "pnpm -C app install", "yarn --cwd app install", "yarn --cwd=app", "bash -c 'cd app && npm ci'",
    ]) {
      expect(targets(command), command).toEqual(["npm install lodahs"]);
    }
  });

  it("does not let a subshell's cd change the folder of later commands", () => {
    write("package.json", TYPO);
    write("app/package.json", { dependencies: {} });
    expect(targets("(cd app && ls) && npm ci")).toEqual(["npm install lodahs"]);
  });

  it("reads nothing when the folder is not known", () => {
    write("package.json", TYPO);
    expect(targets("cd $DIR && npm ci")).toEqual([]);
    expect(targets('npm --prefix "$DIR" ci')).toEqual([]);
    expect(scanManifests(manifestInstalls("npm ci", undefined)).targets).toEqual([]);
  });

  it("knows the folder again after an absolute cd", () => {
    write("package.json", TYPO);
    expect(targets(`cd $DIR; cd ${root} && npm ci`)).toEqual(["npm install lodahs"]);
  });

  it("finds the project from a subfolder, and its workspace root", () => {
    write("package.json", { workspaces: ["packages/*"], ...TYPO });
    write("packages/a/package.json", { dependencies: { expresss: "1.2.3" } });
    mkdirSync(path.join(root, "packages/a/src"));
    expect(targets("npm install", path.join(root, "packages/a/src")).sort()).toEqual(["npm install expresss@1.2.3", "npm install lodahs"]);
  });

  it("reads the workspaces a root install covers, also when one is selected by path or name", () => {
    write("package.json", { workspaces: ["packages/*", "tools/cli", "!packages/skip"] });
    write("packages/a/package.json", { name: "@me/a", ...TYPO });
    write("packages/skip/package.json", { dependencies: { expresss: "1" } });
    write("tools/cli/package.json", { dependencies: { chalkk: "1" } });
    const all = ["npm install chalkk", "npm install lodahs"];
    for (const command of ["npm install", "npm --workspace packages/a install", "npm install -w @me/a"]) {
      expect(targets(command).sort(), command).toEqual(all);
    }
    write("package.json", { workspaces: { packages: ["packages/**"] } });
    expect(targets("yarn")).toContain("npm install lodahs");
  });

  it("reports workspaces it could not list in full, also when the folders found are excluded", () => {
    write("package.json", { workspaces: ["packages/*", "!packages/*"] });
    for (let i = 0; i <= 1_000; i += 1) mkdirSync(path.join(root, "packages", `p${i}`), { recursive: true });
    expect(scan("npm install").failures).toEqual([{ file: "package.json", message: "it has more than 1000 workspace folders" }]);
  });

  it("follows a folder set by env, sudo, uv or eval", () => {
    write("app/package.json", TYPO);
    write("app/r.txt", "reqeusts\n");
    for (const command of ["env -C app npm install", "env --chdir=app CI=1 npm ci", "env -C app sh -c 'npm ci'", "sudo -D app npm ci", "eval 'cd app'; npm install"]) {
      expect(targets(command), command).toEqual(["npm install lodahs"]);
    }
    expect(targets("uv --directory app pip install -r r.txt")).toEqual(["pip install reqeusts"]);
    expect(targets("env -C app true; npm install")).toEqual([]);
    expect(targets("sh -c 'cd app'; npm install")).toEqual([]);
  });

  it("finds every install verb behind an option it does not know", () => {
    write("package.json", TYPO);
    for (const verb of ["ci", "clean-install", "update", "up"]) expect(targets(`npm --fetch-retry-factor 2 ${verb}`), verb).toEqual(["npm install lodahs"]);
  });

  it("reads workspaces named with braces, a question mark or a class", () => {
    write("packages/a/package.json", TYPO);
    for (const pattern of ["packages/{a,b}", "{packages/a,apps/b}", "packages/?", "packages/[ab]", "{packages,apps}/{a,{b,c}}", "packages/{a..c}", "packages/{x,{a..c}}"]) {
      write("package.json", { workspaces: [pattern] });
      expect(scan("npm install"), pattern).toEqual({ targets: [{ target: "npm install lodahs", file: "package.json" }], unscreened: [], failures: [] });
    }
    // An exclusion that is not understood must not hide a folder.
    for (const pattern of ["!packages/[bc]", "!packages/{b..c}"]) {
      write("package.json", { workspaces: ["packages/*", pattern] });
      expect(targets("npm install"), pattern).toEqual(["npm install lodahs"]);
    }
    write("package.json", { workspaces: ["packages/@(a|b)"] });
    expect(scan("npm install").failures).toEqual([{ file: "package.json", message: "it has a workspace pattern LinkVet does not read" }]);
  });

  it("stops and reports when the files take too long to read", () => {
    write("packages/a/package.json", TYPO);
    write("package.json", { workspaces: Array.from({ length: 200_000 }, () => "**") });
    const started = Date.now();
    const result = scanManifests(manifestInstalls("npm install", root), 100);
    expect(result.failures).toEqual([{ file: "the project's dependency files", message: "they took too long to read, so some were not checked" }]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("does not read a very long workspace pattern, and says so", () => {
    write("packages/a/package.json", TYPO);
    for (const long of ["[".repeat(50_000), `{${",".repeat(50_000)}`]) {
      write("package.json", { workspaces: ["packages/*", `packages/${long}`] });
      const started = Date.now();
      expect(scan("npm install")).toEqual({
        targets: [{ target: "npm install lodahs", file: "package.json" }],
        unscreened: [],
        failures: [{ file: "package.json", message: "it has a workspace pattern LinkVet does not read" }],
      });
      expect(Date.now() - started).toBeLessThan(1_000);
    }
  });

  it("keeps to the time limit on many slow workspace patterns", () => {
    write("package.json", { workspaces: Array.from({ length: 2_000 }, () => `${"{a,b}".repeat(9)}${"[".repeat(900)}`) });
    const started = Date.now();
    expect(scanManifests(manifestInstalls("npm install", root), 100).failures).toEqual([{ file: "the project's dependency files", message: "they took too long to read, so some were not checked" }]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("matches stars inside a folder name, and stays fast on a pattern made of many", () => {
    write(`packages/${"a".repeat(200)}/package.json`, TYPO);
    write("packages/web-app/package.json", { dependencies: { chalkk: "1" } });
    const found = (pattern: string) => {
      write("package.json", { workspaces: [`packages/${pattern}`] });
      return targets("npm install");
    };
    for (const pattern of ["web-*", "*-app", "w*b*p", "*web-app*"]) expect(found(pattern), pattern).toEqual(["npm install chalkk"]);
    for (const pattern of ["web", "web-app*app", "*x*", "w.b-*"]) expect(found(pattern), pattern).toEqual([]);
    const started = Date.now();
    expect(found(`${"a*".repeat(7)}b`)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("reports a workspace folder it cannot read, and ignores a missing one", () => {
    symlinkSync("loop", path.join(root, "loop"));
    write("package.json", { workspaces: ["loop/*", "missing/*"] });
    expect(scan("npm install").failures).toEqual([{ file: "package.json", message: "its workspace folder loop could not be read (ELOOP)" }]);
  });

  it("does not look up a workspace of the same project", () => {
    write("package.json", { workspaces: ["packages/*"] });
    write("packages/a/package.json", { name: "reacts" });
    write("packages/b/package.json", { name: "b", dependencies: { reacts: "*" } });
    expect(scan("npm install")).toEqual({ targets: [], unscreened: [], failures: [] });
    // The workspace has version 1.4.0, so npm fetches a dependency on ^2 from the registry.
    write("packages/a/package.json", { name: "reacts", version: "1.4.0" });
    write("packages/b/package.json", { name: "b", dependencies: { reacts: "^1.2.0" } });
    expect(targets("npm install")).toEqual([]);
    write("packages/b/package.json", { name: "b", dependencies: { reacts: "^2.0.0" } });
    expect(targets("npm install")).toEqual(["npm install reacts"]);
  });

  it("does not read an unrelated parent project", () => {
    write("package.json", TYPO);
    write("app/package.json", { dependencies: {} });
    expect(targets("npm ci", path.join(root, "app"))).toEqual([]);
  });
});

describe("package.json and npm lockfiles", () => {
  it("flags nothing in an ordinary project", () => {
    write("package.json", { dependencies: { lodash: "^4", express: "^5", "@types/node": "^22" } });
    expect(scan("npm ci")).toEqual({ targets: [], unscreened: [], failures: [] });
  });

  // Each of these is a real dependency of a large public project, and none is a copycat.
  it("does not flag a scoped name for its last part, or a two-edit match", () => {
    write("package.json", { dependencies: { "@pinojs/redact": "*", "@protobufjs/inquire": "*", "@typescript/typescript6": "*", commondir: "*" } });
    expect(targets("npm ci")).toEqual([]);
  });

  it("flags a scoped name one edit from a popular scoped package", () => {
    write("package.json", { dependencies: { "@anthropic-ai/sdkk": "*", "@whiskeysocket/baileys": "*" } });
    expect(targets("npm ci")).toEqual(["npm install @anthropic-ai/sdkk", "npm install @whiskeysocket/baileys"]);
  });

  it("reads every dependency group npm installs", () => {
    write("package.json", { devDependencies: { lodahs: "*" }, optionalDependencies: { expresss: "*" }, peerDependencies: { chalkk: "*" } });
    expect(targets("npm install").sort()).toEqual(["npm install chalkk", "npm install expresss", "npm install lodahs"]);
  });

  it("checks the real package behind an npm: alias, not the alias", () => {
    write("package.json", { dependencies: { lodash: "npm:lodahs@1.0.0", "expresss": "npm:express@4.0.0" } });
    expect(targets("npm install")).toEqual(["npm install lodahs@1.0.0"]);
  });

  it("skips local and git dependencies, whose name is not a registry package", () => {
    write("package.json", { dependencies: { lodahs: "file:../lodahs", expresss: "workspace:*", chalkk: "github:me/chalkk", axioss: "me/axioss" } });
    expect(targets("npm install")).toEqual([]);
  });

  it("reads transitive names and exact versions from a v3 lockfile", () => {
    write("package-lock.json", {
      lockfileVersion: 3,
      packages: {
        "": { name: "expresss" },
        "node_modules/a/node_modules/lodahs": { version: "1.0.0", resolved: "https://registry.npmjs.org/lodahs/-/lodahs-1.0.0.tgz" },
        "node_modules/lodash": { name: "expresss", version: "2.0.0" },
        "node_modules/chalkk": { link: true, resolved: "packages/chalkk" },
      },
    });
    expect(targets("npm ci").sort()).toEqual(["npm install expresss@2.0.0", "npm install lodahs@1.0.0"]);
  });

  it("reads a v1 lockfile and npm-shrinkwrap.json", () => {
    write("npm-shrinkwrap.json", { lockfileVersion: 1, dependencies: { a: { version: "1.0.0", dependencies: { lodahs: { version: "1.0.0" }, b: { version: "npm:expresss@3.0.0" } } } } });
    expect(targets("npm ci").sort()).toEqual(["npm install expresss@3.0.0", "npm install lodahs@1.0.0"]);
  });

  it("does not send a name from another registry to npm, and reports it as not screened", () => {
    write("package.json", TYPO);
    write("package-lock.json", { packages: { "node_modules/lodahs": { version: "1.0.0", resolved: "https://npm.corp.example/lodahs/-/lodahs-1.0.0.tgz" } } });
    const result = scan("npm ci");
    expect(result.targets).toEqual([]);
    expect(result.unscreened).toEqual([{ name: "lodahs", host: "npm.corp.example", file: "package-lock.json" }]);
  });

  it("checks a listed range on its own when the lockfile does not decide its version", () => {
    write("a/package.json", { dependencies: { lodahs: "^1.0.0" } });
    write("a/package-lock.json", { packages: { "node_modules/lodahs": { version: "1.2.0" } } });
    write("b/package.json", { dependencies: { lodahs: "*" } });
    write("nested/package.json", { dependencies: { lodahs: "*" } });
    write("nested/package-lock.json", { packages: { "node_modules/x/node_modules/lodahs": { version: "1.2.0" } } });
    expect(targets("cd a && npm install")).toEqual(["npm install lodahs@1.2.0"]);
    for (const command of ["cd a && npm update", "(cd a && npm ci); cd b && npm install", "cd nested && npm install"]) {
      expect(targets(command).sort(), command).toEqual(["npm install lodahs", "npm install lodahs@1.2.0"]);
    }
    write("a/package.json", { dependencies: { lodahs: "^2.0.0" } });
    expect(targets("cd a && npm install").sort()).toEqual(["npm install lodahs", "npm install lodahs@1.2.0"]);
  });

  it("does not send a name to npm when the command names another registry", () => {
    write("package.json", TYPO);
    write("package-lock.json", { packages: { "node_modules/lodahs": { version: "1.0.0", resolved: "https://registry.npmjs.org/lodahs/-/lodahs-1.0.0.tgz" } } });
    const result = scan("npm ci --registry https://npm.corp.example/");
    expect(result.targets).toEqual([]);
    expect(result.unscreened.map(({ name, host }) => `${name} ${host}`)).toEqual(["lodahs npm.corp.example"]);
    expect(targets("npm ci --registry=https://registry.npmjs.org/")).toEqual(["npm install lodahs@1.0.0"]);
  });

  it("ignores names that are not valid package names", () => {
    write("package.json", { dependencies: { "lodahs; rm -rf /": "*", "lod\u001b[31mash": "*", "--lodash": "*" } });
    expect(scan("npm ci")).toEqual({ targets: [], unscreened: [], failures: [] });
  });

  it("reports a file it cannot read instead of passing it", () => {
    write("package.json", "{ not json");
    expect(scan("npm ci").failures).toEqual([{ file: "package.json", message: "it is not valid JSON" }]);
    write("package.json", "[]");
    expect(scan("npm ci").failures[0]?.message).toBe("it is not a JSON object");
    write("package.json", " ".repeat(MAX_MANIFEST_BYTES + 1));
    expect(scan("npm ci").failures[0]?.message).toContain("limit");
  });

  it.skipIf(process.platform === "win32")("does not hang on a FIFO", () => {
    execFileSync("mkfifo", [path.join(root, "package.json")]);
    expect(scan("npm ci").failures).toEqual([{ file: "package.json", message: "it is not a regular file" }]);
  });

  it("caps the lookups and says that some names were left out", () => {
    const dependencies = Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz0123456789"].slice(0, MAX_FLAGGED_NAMES + 5).map((letter) => [`express${letter}`, "*"]));
    write("package.json", { dependencies });
    const result = scan("npm ci");
    expect(result.targets).toHaveLength(MAX_FLAGGED_NAMES);
    expect(result.failures[0]?.message).toContain("5 more");
  });

  it("stays fast on a very large lockfile", () => {
    const packages = Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`node_modules/pkg-${i}`, { version: "1.0.0" }]));
    write("package-lock.json", { packages });
    const started = Date.now();
    scan("npm ci");
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("pip requirements files", () => {
  it("reads -r files in every spelling", () => {
    write("req/dev.txt", "reqeusts==2.0.0\n");
    for (const command of [
      "pip install -r req/dev.txt", "pip3 install --requirement req/dev.txt", "pip install --requirement=req/dev.txt", "pip install -rreq/dev.txt",
      "python3 -m pip install -r req/dev.txt", "python -m pip install -U -r req/dev.txt", "uv pip install -r req/dev.txt", "cd req && pip install -r dev.txt",
      "python3.12 -m pip install -r req/dev.txt", "pip3.12 install -r req/dev.txt", ".venv/bin/pip install -r req/dev.txt",
    ]) {
      expect(targets(command), command).toEqual(["pip install reqeusts==2.0.0"]);
    }
  });

  it("reads names past comments, extras, markers, hashes and continuations", () => {
    write("r.txt", "\ufeff# comment\nrequests>=2\nreqeusts[socks]>=2 ; python_version > '3' # why\nnumpyy==1.0 \\\n  --hash=sha256:abc\n./local\ngit+https://example.com/x.git\nflaskk @ https://example.com/f.whl\n");
    expect(targets("pip install -r r.txt").sort()).toEqual(["pip install numpyy==1.0", "pip install reqeusts"]);
  });

  it("follows nested files once, relative to the file that names them", () => {
    write("a/r.txt", "-r b/more.txt\n--requirement=../a/r.txt\n");
    write("a/b/more.txt", "reqeusts\n");
    const result = scan("pip install -r a/r.txt");
    expect(result.targets).toEqual([{ target: "pip install reqeusts", file: "more.txt" }]);
    expect(result.failures).toEqual([]);
  });

  it("does not look a name up on PyPI when the file sets another index", () => {
    write("r.txt", "--index-url https://user:secret@pypi.corp.example/simple\nreqeusts\n");
    const result = scan("pip install -r r.txt");
    expect(result.targets).toEqual([]);
    expect(result.unscreened).toEqual([{ name: "reqeusts", host: "pypi.corp.example", file: "r.txt" }]);
  });

  it("does not look a name up on PyPI when the command or any of the files names another index", () => {
    write("r.txt", "reqeusts\n");
    write("extra.txt", "--extra-index-url https://pypi.corp.example/simple\n-r r.txt\n");
    write("index.txt", "-i https://pypi.corp.example/simple\n");
    for (const command of [
      "pip install -i https://pypi.corp.example/simple -r r.txt", "pip install --index-url=https://pypi.corp.example/simple -r r.txt",
      "pip install -r r.txt --extra-index-url https://pypi.corp.example/simple", "uv pip install --index corp=https://pypi.corp.example/simple -r r.txt",
      "pip install -r extra.txt", "pip install -r r.txt -r index.txt",
    ]) {
      expect(scan(command), command).toEqual({ targets: [], unscreened: [{ name: "reqeusts", host: "pypi.corp.example", file: "r.txt" }], failures: [] });
    }
    expect(targets("pip install -i https://pypi.org/simple -r r.txt")).toEqual(["pip install reqeusts"]);
  });

  it("reads a quoted include and a quoted index", () => {
    write("app/r.txt", "reqeusts\n");
    write("r.txt", '-r "app/r.txt"\n');
    expect(targets("pip install -r r.txt")).toEqual(["pip install reqeusts"]);
    write("r.txt", "--index-url 'https://pypi.corp.example/simple'\n-r 'app/r.txt'\n");
    expect(scan("pip install -r r.txt").unscreened).toEqual([{ name: "reqeusts", host: "pypi.corp.example", file: "r.txt" }]);
  });

  it("finds install after pip's own options", () => {
    write("r.txt", "reqeusts\n");
    for (const command of [
      "pip --proxy http://p.example:3128 install -r r.txt", "pip -q install -r r.txt", "python3 -I -m pip install -r r.txt",
      "uv --quiet pip install -r r.txt", "pip install -qr r.txt",
    ]) {
      expect(targets(command), command).toEqual(["pip install reqeusts"]);
    }
  });

  it("reports UTF-16 text it cannot read", () => {
    writeFileSync(path.join(root, "r.txt"), Buffer.from("\ufeffreqeusts\n", "utf16le"));
    expect(scan("pip install -r r.txt").failures[0]?.message).toBe("it is not UTF-8 text");
  });

  it("says nothing about a missing file, because pip stops there too", () => {
    expect(scan("pip install -r nope.txt")).toEqual({ targets: [], unscreened: [], failures: [] });
  });
});

describe("the hook on a dependency file", () => {
  // The registry has no lodahs, and knows an old, established yazl.
  const requests: string[] = [];
  const deps = testDeps({
    fetch: async (input) => {
      const url = toUrl(input);
      requests.push(url.href);
      if (url.pathname.startsWith("/yazl")) {
        const versions = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`1.0.${i}`, { name: "yazl", version: `1.0.${i}` }]));
        return jsonResponse({ name: "yazl", "dist-tags": { latest: "1.0.11" }, versions, time: { created: "2015-01-01T00:00:00Z" }, maintainers: [{ name: "a" }] });
      }
      return jsonResponse({ error: "Not found" }, 404);
    },
  });
  const run = async (command: string, options: { mode?: string; payload?: Record<string, unknown> } = {}) => {
    requests.length = 0;
    let stderr = "";
    let stdout = "";
    const payload = options.payload ?? { tool_input: { command }, cwd: root };
    const code = await runHook(JSON.stringify(payload), {
      deps, env: {}, policy: { mode: options.mode ?? "advisory" }, stderr: (c) => { stderr += c; }, stdout: (c) => { stdout += c; },
    });
    return { code, stderr, stdout };
  };

  it("blocks npm ci when a listed package is a missing lookalike, and names the file", async () => {
    write("package.json", TYPO);
    const { code, stderr } = await run("npm ci");
    expect(code).toBe(2);
    expect(stderr).toContain("lodahs");
    expect(stderr).toContain("Listed in package.json");
    expect(stderr.trim().endsWith("status: HIGH_RISK")).toBe(true);
    expect(requests.every((url) => url.includes("lodahs"))).toBe(true);
  });

  it("reads the folder from Cursor and VS Code payloads too", async () => {
    write("package.json", TYPO);
    const cursor = await run("", { payload: { command: "npm ci", cwd: root } });
    expect(JSON.parse(cursor.stdout).permission).toBe("deny");
    const vscode = await run("", { payload: { toolName: "bash", toolArgs: { command: "npm ci" }, cwd: root } });
    expect(JSON.parse(vscode.stdout).permissionDecision).toBe("deny");
  });

  it("only reports in audit mode", async () => {
    write("package.json", TYPO);
    const { code, stderr } = await run("npm ci", { mode: "audit" });
    expect(code).toBe(0);
    expect(stderr).toContain("HIGH_RISK");
  });

  it("stays silent on an established package with a similar name", async () => {
    write("package.json", { dependencies: { yazl: "^1.0.0" } });
    expect(await run("npm ci", { mode: "enforce" })).toEqual({ code: 0, stderr: "", stdout: "" });
    expect(requests.length).toBeGreaterThan(0);
  });

  it("finds the age of a similar name whose registry document is large", async () => {
    // preact: the short document has no dates, and the full one is about 2 MB.
    write("package.json", { dependencies: { preact: "^10" } });
    const versions = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`10.0.${i}`, { name: "preact", version: `10.0.${i}` }]));
    const base = { name: "preact", "dist-tags": { latest: "10.0.11" }, versions };
    let stderr = "";
    const code = await runHook(JSON.stringify({ tool_input: { command: "npm ci" }, cwd: root }), {
      env: {}, policy: { mode: "enforce" }, stdout: () => {}, stderr: (c) => { stderr += c; },
      deps: testDeps({
        fetch: async (_input, init) => new Headers(init?.headers).get("accept")?.includes("install-v1")
          ? jsonResponse(base)
          : jsonResponse({ ...base, time: { created: "2015-09-11T00:00:00Z" }, readme: "x".repeat(2_000_000) }),
      }),
    });
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  });

  it("still warns when npm took the name down and the lockfile asks for an older version", async () => {
    write("package-lock.json", { packages: { "node_modules/lodahs": { version: "1.0.0" } } });
    const versions = Object.fromEntries(["1.0.0", "0.0.1-security"].map((version) => [version, { name: "lodahs", version }]));
    let stderr = "";
    const code = await runHook(JSON.stringify({ tool_input: { command: "npm ci" }, cwd: root }), {
      env: {}, policy: { mode: "enforce" }, stdout: () => {}, stderr: (c) => { stderr += c; },
      deps: testDeps({
        fetch: async () => jsonResponse({ name: "lodahs", "dist-tags": { latest: "0.0.1-security" }, versions, time: { created: "2015-01-01T00:00:00Z" }, maintainers: [{ name: "a" }] }),
      }),
    });
    expect(code).toBe(2);
    expect(stderr).toContain("lodahs");
  });

  it("sees a takedown that only the full registry document has", async () => {
    write("package.json", TYPO);
    const versions = { "1.0.0": { name: "lodahs", version: "1.0.0" } };
    let stderr = "";
    const code = await runHook(JSON.stringify({ tool_input: { command: "npm ci" }, cwd: root }), {
      env: {}, policy: { mode: "enforce" }, stdout: () => {}, stderr: (c) => { stderr += c; },
      deps: testDeps({
        fetch: async (_input, init) => new Headers(init?.headers).get("accept")?.includes("install-v1")
          ? jsonResponse({ name: "lodahs", "dist-tags": { latest: "1.0.0" }, versions, maintainers: [{ name: "a" }] })
          : jsonResponse({ name: "lodahs", "dist-tags": { latest: "0.0.1-security" }, versions, time: { created: "2015-01-01T00:00:00Z" }, maintainers: [{ name: "a" }] }),
      }),
    });
    expect(code).toBe(2);
    expect(stderr).toContain("security-holding");
  });

  it("makes no request for an ordinary project", async () => {
    write("package.json", { dependencies: { express: "^5" } });
    expect(await run("npm ci", { mode: "enforce" })).toEqual({ code: 0, stderr: "", stdout: "" });
    expect(requests).toEqual([]);
  });

  it("treats an unreadable file as a failed check", async () => {
    write("package.json", "{");
    const strict = await run("npm ci", { mode: "enforce" });
    expect(strict.code).toBe(2);
    expect(strict.stderr).toContain("SCAN_FAILED");
    const advisory = await run("npm ci");
    expect(advisory.code).toBe(0);
    expect(advisory.stderr).toContain("SCAN_FAILED");
  });

  it("asks about a lookalike from another registry, and blocks it in enforce", async () => {
    write("package-lock.json", { packages: { "node_modules/lodahs": { version: "1.0.0", resolved: "https://npm.corp.example/l.tgz" } } });
    const advisory = await run("npm ci");
    expect(JSON.parse(advisory.stdout).hookSpecificOutput.permissionDecision).toBe("ask");
    expect(advisory.stderr).toContain("npm.corp.example");
    expect((await run("npm ci", { mode: "enforce" })).code).toBe(2);
    expect(requests).toEqual([]);
  });

  it("changes nothing when the payload has no folder", async () => {
    write("package.json", TYPO);
    expect((await run("", { payload: { tool_input: { command: "npm ci" } }, mode: "enforce" })).code).toBe(0);
    expect((await run("", { payload: { tool_input: { command: "npm ci" }, cwd: "relative" }, mode: "enforce" })).code).toBe(0);
  });
});
