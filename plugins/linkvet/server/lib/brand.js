import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
/**
 * Product identity.
 *
 * To rename, change `name` (and `repository`, if the GitHub repo moves) in
 * ../brand.json, then set package.json `name` and `bin` to the same `name`.
 * Runtime strings read this file. Do not hardcode the product name in src/.
 */
const file = require("../brand.json");
export const PRODUCT_NAME = file.name;
export const DISPLAY_NAME = file.displayName;
export const REPO_SLUG = file.repository;
export const REPO_URL = `https://github.com/${REPO_SLUG}`;
const [repoOwner = "", repoName = PRODUCT_NAME] = REPO_SLUG.split("/");
export const SITE_URL = `https://${repoOwner}.github.io/${repoName}`;
export const REPORT_DIR = `${PRODUCT_NAME}-reports`;
export const ENV_PREFIX = PRODUCT_NAME.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
export function envVar(suffix) {
    return `${ENV_PREFIX}_${suffix}`;
}
