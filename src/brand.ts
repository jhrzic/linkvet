import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Product identity.
 *
 * To rename, change `name` (and `repository`, if the GitHub repo moves) in
 * ../brand.json, then set package.json `name` and `bin` to the same `name`.
 * `site` is the product URL (https origin, no path). Runtime strings read this
 * file. Do not hardcode the product name in src/.
 */
const file = require("../brand.json") as {
  name: string;
  displayName: string;
  repository: string;
  site?: string;
};

export const PRODUCT_NAME: string = file.name;
export const DISPLAY_NAME: string = file.displayName;
export const REPO_SLUG: string = file.repository;
export const REPO_URL = `https://github.com/${REPO_SLUG}`;

const [repoOwner = "", repoName = PRODUCT_NAME] = REPO_SLUG.split("/");
export const SITE_URL = productSite(file.site, repoOwner, repoName);

/**
 * `brand.json` `site` when it is an https origin (optional port, no user, path,
 * query, or hash). A trailing slash is dropped. Anything else falls back to GitHub Pages.
 */
export function productSite(site: string | undefined, owner: string, repo: string): string {
  const fallback = `https://${owner}.github.io/${repo}`;
  if (typeof site !== "string") return fallback;
  let url: URL;
  try {
    url = new URL(site);
  } catch {
    return fallback;
  }
  if (url.protocol !== "https:") return fallback;
  if (url.username !== "" || url.password !== "") return fallback;
  if (url.pathname !== "/" && url.pathname !== "") return fallback;
  if (url.search !== "" || url.hash !== "") return fallback;
  return url.origin;
}
export const REPORT_DIR = `${PRODUCT_NAME}-reports`;
export const ENV_PREFIX = PRODUCT_NAME.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

export function envVar(suffix: string): string {
  return `${ENV_PREFIX}_${suffix}`;
}
