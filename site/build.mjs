import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const brand = JSON.parse(readFileSync(path.join(here, "..", "brand.json"), "utf8"));
// The version npm serves, which can be older than package.json on main. Update it after each publish.
const npmVersion = "0.2.0-beta.3";
const base = process.env.BASE_PATH
  ? `${process.env.BASE_PATH.startsWith("/") ? "" : "/"}${process.env.BASE_PATH}`.replace(/\/?$/, "/")
  : "/";
const owner = String(brand.repository).split("/")[0];
const repoName = String(brand.repository).split("/")[1];
// Absolute site URL for canonical, Open Graph and sitemap: brand.json `site`, so the
// GitHub Pages copy names the product site as canonical. SITE_URL overrides it.
const site = (process.env.SITE_URL || brand.site || `https://${owner}.github.io/${repoName}`).replace(/\/+$/, "");
if (!/^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._~-]+)*$/i.test(site)) throw new Error(`SITE_URL is not a plain https URL: ${site}`);

const indexTemplate = readFileSync(path.join(here, "index.template.html"), "utf8");
// The privacy page reuses the landing page's stylesheet.
const style = indexTemplate.match(/ {4}<style>[\s\S]*?<\/style>/)?.[0];
if (!style) throw new Error("No <style> block in index.template.html");

function render(file, template) {
  const html = template
    .replaceAll("__STYLE__", style)
    .replaceAll("__DISPLAY__", brand.displayName)
    .replaceAll("__NAME__", brand.name)
    .replaceAll("__ENV__", `${brand.name.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}_`)
    .replaceAll("__NPM_VERSION__", npmVersion)
    .replaceAll("__REPO_SLUG__", brand.repository)
    .replaceAll("__REPO__", `https://github.com/${brand.repository}`)
    .replaceAll("__SITE__", site)
    .replaceAll("__BASE__", base);
  const leftover = html.match(/__[A-Z_]+__/);
  if (leftover) throw new Error(`Unreplaced placeholder ${leftover[0]} in ${file}`);
  return html;
}
const html = render("index.template.html", indexTemplate);
const privacy = render("privacy.template.html", readFileSync(path.join(here, "privacy.template.html"), "utf8"));
const directory = render("directory.template.html", readFileSync(path.join(here, "directory.template.html"), "utf8"));

const dist = path.join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, "screenshots"), { recursive: true });
writeFileSync(path.join(dist, "index.html"), html);
// Netlify and GitHub Pages both serve 404.html for unknown paths.
writeFileSync(path.join(dist, "404.html"), render("404.template.html", readFileSync(path.join(here, "404.template.html"), "utf8")));
mkdirSync(path.join(dist, "privacy"), { recursive: true });
writeFileSync(path.join(dist, "privacy", "index.html"), privacy);
mkdirSync(path.join(dist, "directory"), { recursive: true });
writeFileSync(path.join(dist, "directory", "index.html"), directory);
cpSync(path.join(here, "badges"), path.join(dist, "badges"), { recursive: true });
cpSync(path.join(here, "logo"), path.join(dist, "logo"), { recursive: true });
for (const file of ["social-image.png", "logo.png", "favicon.svg", "favicon.ico", "favicon-192.png", "apple-touch-icon.png"]) {
  copyFileSync(path.join(here, file), path.join(dist, file));
}
// Apps cache a preview image by its URL, so rename social-image.png when it changes. Links
// shared before the rename still point at og.png, so it serves the same picture.
copyFileSync(path.join(here, "social-image.png"), path.join(dist, "og.png"));
// IndexNow (Bing, Yandex and others) checks this file at the host root before it accepts
// a submission. The key is public by design; it only shows that we control the host.
const indexNowKey = "2d38ea528523464b8221ccab0147fbd9";
if (base === "/") writeFileSync(path.join(dist, `${indexNowKey}.txt`), indexNowKey);
// robots.txt only counts at a host root, so skip it on a project path such as /linkvet/.
if (base === "/") writeFileSync(path.join(dist, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
// security.txt (RFC 9116) also only counts at a host root. The date is just under a year after each build.
if (base === "/") {
  const expires = new Date(Date.now() + 364 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  mkdirSync(path.join(dist, ".well-known"), { recursive: true });
  writeFileSync(
    path.join(dist, ".well-known", "security.txt"),
    `Contact: https://github.com/${brand.repository}/security/advisories/new\nExpires: ${expires}\nPreferred-Languages: en\nCanonical: ${site}/.well-known/security.txt\nPolicy: https://github.com/${brand.repository}/blob/main/SECURITY.md\n`,
  );
}
writeFileSync(
  path.join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${site}/</loc></url>\n  <url><loc>${site}/privacy/</loc></url>\n</urlset>\n`,
);
cpSync(path.join(here, "..", "docs", "screenshots"), path.join(dist, "screenshots"), { recursive: true });
console.log(`Built ${path.join(dist, "index.html")} with base ${base} and site ${site}`);
