import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const brand = JSON.parse(readFileSync(path.join(here, "..", "brand.json"), "utf8"));
const pkg = JSON.parse(readFileSync(path.join(here, "..", "package.json"), "utf8"));
const base = process.env.BASE_PATH
  ? `${process.env.BASE_PATH.startsWith("/") ? "" : "/"}${process.env.BASE_PATH}`.replace(/\/?$/, "/")
  : "/";
const owner = String(brand.repository).split("/")[0];
const repoName = String(brand.repository).split("/")[1];
// Absolute site URL for canonical, Open Graph and sitemap. SITE_URL overrides the
// GitHub Pages default, for example once a custom domain serves the site.
const site = (process.env.SITE_URL || `https://${owner}.github.io/${repoName}`).replace(/\/+$/, "");
if (!/^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._~-]+)*$/i.test(site)) throw new Error(`SITE_URL is not a plain https URL: ${site}`);

const html = readFileSync(path.join(here, "index.template.html"), "utf8")
  .replaceAll("__DISPLAY__", brand.displayName)
  .replaceAll("__NAME__", brand.name)
  .replaceAll("__VERSION__", pkg.version)
  .replaceAll("__REPO_SLUG__", brand.repository)
  .replaceAll("__REPO__", `https://github.com/${brand.repository}`)
  .replaceAll("__SITE__", site)
  .replaceAll("__BASE__", base);
const leftover = html.match(/__[A-Z_]+__/);
if (leftover) throw new Error(`Unreplaced placeholder ${leftover[0]} in index.template.html`);

const dist = path.join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, "screenshots"), { recursive: true });
writeFileSync(path.join(dist, "index.html"), html);
copyFileSync(path.join(here, "og.png"), path.join(dist, "og.png"));
copyFileSync(path.join(here, "favicon.svg"), path.join(dist, "favicon.svg"));
// robots.txt only counts at a host root, so skip it on a project path such as /linkvet/.
if (base === "/") writeFileSync(path.join(dist, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
writeFileSync(
  path.join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${site}/</loc></url>\n</urlset>\n`,
);
cpSync(path.join(here, "..", "docs", "screenshots"), path.join(dist, "screenshots"), { recursive: true });
console.log(`Built ${path.join(dist, "index.html")} with base ${base} and site ${site}`);
