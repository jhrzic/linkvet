#!/usr/bin/env node
// Builds the Claude Code plugin runtime under plugins/linkvet/server/.
// The output is committed so a marketplace install needs no npm publish and no build step.
// CI rebuilds it and fails if the committed copy differs from the source.
//
// The runtime is shipped as readable files, not one bundle, so each file can be reviewed
// and stays far below the plugin directory's per-file size limit:
//   server/lib/          one ES module per file in src/, compiled by TypeScript with comments kept.
//   server/vendor/       the files of the npm dependencies that the runtime loads, copied
//                        unchanged except that each import of another package names the
//                        vendored file by a relative path, with a minimal package.json and the
//                        package's license. The folder is not named node_modules: the plugin
//                        directory asks plugins not to ship one, and with relative imports Node
//                        never searches a node_modules folder for the runtime.
//
// Three modules are swapped for their src/plugin-build/ versions, so the plugin holds no code
// that reads ambient credentials, threat-intel or LLM API keys, or a rules folder from the
// environment. The MCP SDK's ajv validator (runtime code generation) is replaced by
// scripts/plugin-vendor/ajv-provider.js, and ajv is not shipped.
import { build } from "esbuild";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pluginDir = join(root, "plugins", "linkvet");
const finalDir = join(pluginDir, "server");
// Build into a staging folder and swap it in only after everything succeeded,
// so a failed build never leaves the plugin without its runtime.
const serverDir = join(pluginDir, ".server-staging");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const srcDir = join(root, "src");
const variantDir = join(srcDir, "plugin-build");
const nodeModules = join(root, "node_modules");
const posix = (path) => path.split(sep).join("/");
const VENDOR = "vendor";

/** src modules replaced in the plugin runtime by the file of the same name in src/plugin-build/. */
const VARIANTS = ["intel.ts", "llm.ts", "runtime-config.ts"];
const AJV_PROVIDER = join(nodeModules, "@modelcontextprotocol", "sdk", "dist", "esm", "validation", "ajv-provider.js");
const AJV_STAND_IN = join(root, "scripts", "plugin-vendor", "ajv-provider.js");

// 1. Find every file the runtime loads, resolved the way Node resolves them (esbuild with
//    platform node follows the same package exports and conditions). Nothing is emitted here.
const swap = {
  name: "linkvet-plugin-swaps",
  setup(b) {
    b.onLoad({ filter: /\.ts$/ }, (args) => {
      const rel = posix(relative(srcDir, args.path));
      if (VARIANTS.includes(rel)) return { contents: readFileSync(join(variantDir, rel), "utf8"), loader: "ts", resolveDir: dirname(args.path) };
      return undefined;
    });
    b.onLoad({ filter: /ajv-provider\.js$/ }, (args) =>
      args.path === AJV_PROVIDER ? { contents: readFileSync(AJV_STAND_IN, "utf8"), loader: "js" } : undefined,
    );
  },
};
const analysis = await build({
  entryPoints: [join(srcDir, "cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  write: false,
  metafile: true,
  outfile: join(serverDir, "analysis.mjs"),
  logLevel: "warning",
  plugins: [swap],
});
const inputs = Object.keys(analysis.metafile.inputs).map((p) => join(root, p));

// Where each runtime input is written, so imports of other packages can be pointed at it.
const outputOf = (input) => {
  if (input.startsWith(srcDir + sep)) return join(serverDir, "lib", relative(srcDir, input).replace(/\.ts$/, ".js"));
  if (input.startsWith(nodeModules + sep)) return join(serverDir, VENDOR, relative(nodeModules, input));
  throw new Error(`Unexpected runtime input outside src/ and node_modules/: ${input}`);
};
/**
 * Rewrites each import of another package (a bare specifier such as "zod/v4") in a file to the
 * relative path of the vendored file that esbuild resolved it to, the file Node would load.
 */
function relink(input, code) {
  const meta = analysis.metafile.inputs[posix(relative(root, input))];
  const done = new Set();
  for (const entry of meta?.imports ?? []) {
    const original = entry.original;
    if (!original || done.has(original) || entry.external || original.startsWith(".") || original.startsWith("/") || original.startsWith("node:")) continue;
    const target = join(root, entry.path);
    if (!target.startsWith(nodeModules + sep)) continue;
    let spec = posix(relative(dirname(outputOf(input)), outputOf(target)));
    if (!spec.startsWith(".")) spec = `./${spec}`;
    const quoted = original.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const pattern = new RegExp(`(\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)(["'])${quoted}\\2`, "g");
    const next = code.replace(pattern, (_m, lead, q) => `${lead}${q}${spec}${q}`);
    if (next === code) throw new Error(`Could not relink import "${original}" in ${relative(root, input)}`);
    done.add(original);
    code = next;
  }
  return code;
}

rmSync(serverDir, { recursive: true, force: true });
mkdirSync(join(serverDir, "lib"), { recursive: true });

// 2. Compile each src module on its own, keeping comments and the directory layout.
const packages = new Set();
for (const input of inputs.sort()) {
  if (input.startsWith(srcDir + sep)) {
    const rel = relative(srcDir, input);
    if (rel.startsWith(`plugin-build${sep}`)) throw new Error(`src/plugin-build is only used as a swap: ${rel}`);
    const source = VARIANTS.includes(posix(rel)) ? join(variantDir, rel) : input;
    const { outputText } = ts.transpileModule(readFileSync(source, "utf8"), {
      fileName: source,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: false, verbatimModuleSyntax: false, isolatedModules: true },
    });
    const out = join(serverDir, "lib", rel.replace(/\.ts$/, ".js"));
    if (VARIANTS.includes(posix(rel)) && /^\s*import\s[^"']*["']\./m.test(outputText.replace(/^\s*import type .*$/gm, ""))) {
      throw new Error(`src/plugin-build/${rel} must not import other modules at runtime`);
    }
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, relink(input, outputText));
  } else if (input.startsWith(nodeModules + sep)) {
    // 3. Copy dependency files unchanged, except the ajv provider.
    const rel = relative(nodeModules, input);
    const parts = rel.split(sep);
    packages.add(parts[0].startsWith("@") ? join(parts[0], parts[1]) : parts[0]);
    const out = outputOf(input);
    mkdirSync(dirname(out), { recursive: true });
    if (input === AJV_PROVIDER) copyFileSync(AJV_STAND_IN, out);
    else if (/\.(c?js|mjs)$/.test(input)) writeFileSync(out, relink(input, readFileSync(input, "utf8")));
    else copyFileSync(input, out);
  } else {
    throw new Error(`Unexpected runtime input outside src/ and node_modules/: ${input}`);
  }
}
for (const name of [...packages].sort()) {
  const from = join(nodeModules, name);
  const to = join(serverDir, VENDOR, name);
  // Only the fields Node reads for a file loaded by path ("type") and the identifying ones.
  // exports, scripts and the rest do not apply once every import is a relative path.
  // When upstream sets no "type", it is taken from the module format esbuild found in the files
  // shipped, so Node does not have to guess (and warn) while loading them.
  const upstream = JSON.parse(readFileSync(join(from, "package.json"), "utf8"));
  const formats = new Set(
    Object.entries(analysis.metafile.inputs)
      .filter(([path]) => join(root, path).startsWith(from + sep) && /\.js$/.test(path))
      .map(([, meta]) => meta.format),
  );
  const detected = formats.size === 1 ? ({ esm: "module", cjs: "commonjs" })[[...formats][0]] : undefined;
  const type = upstream.type ?? detected;
  const minimal = { name: upstream.name, version: upstream.version, license: upstream.license, ...(type ? { type } : {}) };
  writeFileSync(join(to, "package.json"), `${JSON.stringify(minimal, null, 2)}\n`);
  for (const file of readdirSync(from)) {
    if (/^(licen[cs]e|copying|notice)(\.|$)/i.test(file)) copyFileSync(join(from, file), join(to, file));
  }
}
for (const name of ["ajv", "ajv-formats"]) {
  if (packages.has(name)) throw new Error(`${name} must not be shipped in the plugin runtime`);
}
if (!existsSync(join(serverDir, VENDOR, relative(nodeModules, AJV_PROVIDER)))) {
  throw new Error("The MCP SDK no longer loads validation/ajv-provider.js; review scripts/plugin-vendor/ajv-provider.js");
}

// The runtime resolves ../brand.json, ../package.json and ../rules relative to lib/.
cpSync(join(root, "brand.json"), join(serverDir, "brand.json"));
const vendored = Object.fromEntries(
  [...packages].sort().map((name) => [name, JSON.parse(readFileSync(join(nodeModules, name, "package.json"), "utf8")).version]),
);
writeFileSync(
  join(serverDir, "package.json"),
  `${JSON.stringify({ name: pkg.name, version: pkg.version, private: true, type: "module", license: pkg.license, description: "LinkVet runtime for the Claude Code plugin. Generated by scripts/build-plugin.mjs; do not edit.", main: "./lib/cli.js", vendoredDependencies: vendored }, null, 2)}\n`,
);
mkdirSync(join(serverDir, "rules"));
for (const file of readdirSync(join(root, "rules"))) {
  if (file.endsWith(".yaml") || file.endsWith(".yml")) cpSync(join(root, "rules", file), join(serverDir, "rules", file));
}
cpSync(join(root, "LICENSE"), join(serverDir, "LICENSE"));
rmSync(finalDir, { recursive: true, force: true });
renameSync(serverDir, finalDir);
process.stdout.write(`Built ${join("plugins", "linkvet", "server")} for ${pkg.name} ${pkg.version} (${packages.size} vendored packages)\n`);
