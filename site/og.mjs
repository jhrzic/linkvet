// Renders og.html to social-image.png (1200x630) with the preinstalled Playwright Chromium.
// Run by hand after editing og.html. The PNG is committed so the Pages build needs
// no browser. Playwright is not a dependency of this repo: with a global install, run
// NODE_PATH="$(npm root -g)" node site/og.mjs
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// CommonJS resolution honours NODE_PATH, so a global Playwright is found (see above).
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, "og.html")).href);
await page.screenshot({ path: path.join(here, "social-image.png") });
await browser.close();
console.log("Wrote site/social-image.png");
