import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const brand = JSON.parse(readFileSync(path.join(here, "..", "brand.json"), "utf8"));
const base = process.env.BASE_PATH
  ? `${process.env.BASE_PATH.startsWith("/") ? "" : "/"}${process.env.BASE_PATH}`.replace(/\/?$/, "/")
  : "/";
const owner = String(brand.repository).split("/")[0];
const repoName = String(brand.repository).split("/")[1];
const html = readFileSync(path.join(here, "index.template.html"), "utf8")
  .replaceAll("__DISPLAY__", brand.displayName)
  .replaceAll("__NAME__", brand.name)
  .replaceAll("__REPO_SLUG__", brand.repository)
  .replaceAll("__REPO__", `https://github.com/${brand.repository}`)
  .replaceAll("__SITE__", `https://${owner}.github.io/${repoName}`)
  .replaceAll("__BASE__", base);

const dist = path.join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, "screenshots"), { recursive: true });
writeFileSync(path.join(dist, "index.html"), html);
cpSync(path.join(here, "..", "docs", "screenshots"), path.join(dist, "screenshots"), { recursive: true });
console.log(`Built ${path.join(dist, "index.html")} with base ${base}`);
