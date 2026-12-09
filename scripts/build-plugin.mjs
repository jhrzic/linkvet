#!/usr/bin/env node
// Builds the Claude Code plugin runtime under plugins/linkvet/server/.
// The output is committed so a marketplace install needs no npm publish and no build step.
// CI rebuilds it and fails if the committed copy differs from the source.
//
// The runtime is shipped as readable files, not one bundle, so each file can be reviewed
// and stays far below the plugin directory's per-file size limit:
//   server/lib/          one ES module per file in src/, compiled by TypeScript with comments kept.
//   server/node_modules/ the files of the npm dependencies that the runtime loads, copied
//                        unchanged, with each package's package.json and license.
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
    writeFileSync(out, outputText);
  } else if (input.startsWith(nodeModules + sep)) {
    // 3. Copy dependency files unchanged, except the ajv provider.
    const rel = relative(nodeModules, input);
    const parts = rel.split(sep);
    packages.add(parts[0].startsWith("@") ? join(parts[0], parts[1]) : parts[0]);
    const out = join(serverDir, "node_modules", rel);
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(input === AJV_PROVIDER ? AJV_STAND_IN : input, out);
  } else {
    throw new Error(`Unexpected runtime input outside src/ and node_modules/: ${input}`);
  }
}
for (const name of [...packages].sort()) {
  const from = join(nodeModules, name);
  const to = join(serverDir, "node_modules", name);
  copyFileSync(join(from, "package.json"), join(to, "package.json"));
  for (const file of readdirSync(from)) {
    if (/^(licen[cs]e|copying|notice)(\.|$)/i.test(file)) copyFileSync(join(from, file), join(to, file));
  }
}
for (const name of ["ajv", "ajv-formats"]) {
  if (packages.has(name)) throw new Error(`${name} must not be shipped in the plugin runtime`);
}
if (!existsSync(join(serverDir, "node_modules", relative(nodeModules, AJV_PROVIDER)))) {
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
