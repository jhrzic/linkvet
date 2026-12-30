import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "dist");
const port = Number(process.env.PORT || 44731);
const types = { ".html": "text/html; charset=utf-8", ".png": "image/png", ".css": "text/css", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  // Serve a directory's index.html, as the production host does for /privacy/.
  const requested = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
  let file = path.normalize(path.join(root, requested));
  if (file.startsWith(root) && existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
    // The same page the production host serves for a missing path.
    const missing = path.join(root, "404.html");
    if (!existsSync(missing)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found. Run node site/build.mjs first.");
      return;
    }
    res.writeHead(404, { "content-type": types[".html"] });
    createReadStream(missing).pipe(res);
    return;
  }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(port, "0.0.0.0", () => {
  console.log(`LinkVet site at http://127.0.0.1:${port}`);
});
