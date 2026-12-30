// Renders the PNG and ICO icons from site/logo/*.svg with the preinstalled Playwright
// Chromium. Run by hand after editing a logo SVG; the output is committed so the Pages
// and Netlify builds need no browser. Playwright is not a dependency of this repo: with a
// global install, run NODE_PATH="$(npm root -g)" node site/icons.mjs
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();

async function png(source, size) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const data = readFileSync(path.join(here, "logo", source)).toString("base64");
  await page.setContent(`<body style="margin:0"><img style="display:block" width="${size}" height="${size}" src="data:image/svg+xml;base64,${data}"></body>`);
  const image = await page.screenshot({ omitBackground: true });
  await page.close();
  return image;
}

// An ICO file is a 6-byte header, a 16-byte entry per image, then the PNG data.
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size, at);
    header.writeUInt8(size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

const out = (name, data) => writeFileSync(path.join(here, name), data);
copyFileSync(path.join(here, "logo", "linkvet-icon.svg"), path.join(here, "favicon.svg"));
const sizes = [16, 32, 48];
out("favicon.ico", ico(await Promise.all(sizes.map(async (size) => ({ size, data: await png("linkvet-icon.svg", size) })))));
out("favicon-192.png", await png("linkvet-icon.svg", 192));
// Full-bleed squares: iOS rounds the corners itself, and search crops the logo.
out("apple-touch-icon.png", await png("linkvet-square.svg", 180));
out("logo.png", await png("linkvet-square.svg", 512));
await browser.close();
console.log("Wrote site/favicon.svg, favicon.ico, favicon-192.png, apple-touch-icon.png and logo.png");
