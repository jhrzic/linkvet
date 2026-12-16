import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import zlib from "node:zlib";

import { assertPublicLiteral, createPinnedLookup, normalizeHost, type ResolveHost } from "./ssrf.js";

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

// One lookup both validates the address and is the address the socket connects to.
// Literal IPs never reach lookup, so each request checks those before connect.
// The URL hostname stays in place for the Host header, TLS SNI, and certificate check.
export function createPinnedFetch(resolveHost: ResolveHost): typeof fetch {
  const lookup = createPinnedLookup(resolveHost);
  const httpAgent = new http.Agent({ keepAlive: false, lookup, maxSockets: 32, autoSelectFamily: false });
  const httpsAgent = new https.Agent({ keepAlive: false, lookup, maxSockets: 32, autoSelectFamily: false });
  const agents = { lookup, httpAgent, httpsAgent };

  return async (input, init) => {
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.delete("content-length");
    headers.delete("transfer-encoding");
    headers.set("connection", "close");
    if (!headers.has("accept-encoding")) headers.set("accept-encoding", "identity");
    const method = request.method.toUpperCase();
    const buffered = method === "GET" || method === "HEAD" ? undefined : new Uint8Array(await request.arrayBuffer());
    const body = buffered && buffered.byteLength > 0 ? buffered : undefined;
    return send(new URL(request.url), {
      method,
      headers,
      body,
      redirect: request.redirect,
      signal: request.signal,
      remaining: MAX_REDIRECTS,
    }, agents);
  };
}

interface Attempt {
  method: string;
  headers: Headers;
  body?: Uint8Array;
  redirect: "follow" | "error" | "manual";
  signal: AbortSignal;
  remaining: number;
}

interface Agents {
  lookup: ReturnType<typeof createPinnedLookup>;
  httpAgent: http.Agent;
  httpsAgent: https.Agent;
}

async function send(url: URL, attempt: Attempt, agents: Agents): Promise<Response> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError(`Only http and https URLs can be fetched (${url.protocol})`);
  }
  assertPublicLiteral(url.hostname);
  const message = await rawRequest(url, attempt, agents);
  const status = message.statusCode ?? 0;
  const location = message.headers.location;
  if (!REDIRECT.has(status) || attempt.redirect === "manual" || !location) {
    return toResponse(message);
  }
  discard(message);
  if (attempt.redirect === "error") throw new TypeError(`Unexpected redirect from ${url.href}`);
  if (attempt.remaining <= 0) throw new TypeError(`Too many redirects from ${url.href}`);
  const next = new URL(Array.isArray(location) ? location[0] ?? "" : location, url);
  if (next.protocol !== "http:" && next.protocol !== "https:") {
    throw new TypeError(`Redirect target is not http(s): ${next.href}`);
  }
  let method = attempt.method;
  let body = attempt.body;
  const headers = new Headers(attempt.headers);
  if ((status === 301 || status === 302 || status === 303) && method !== "GET" && method !== "HEAD") {
    method = "GET";
    body = undefined;
    headers.delete("content-type");
    headers.delete("content-length");
  }
  if (next.origin !== url.origin) {
    headers.delete("authorization");
    headers.delete("proxy-authorization");
    headers.delete("cookie");
  }
  return send(next, { ...attempt, method, headers, body, remaining: attempt.remaining - 1 }, agents);
}

function rawRequest(url: URL, attempt: Attempt, agents: Agents): Promise<http.IncomingMessage> {
  const secure = url.protocol === "https:";
  const host = normalizeHost(url.hostname);
  const options: https.RequestOptions & { autoSelectFamily?: boolean } = {
    method: attempt.method,
    headers: headerRecord(attempt.headers),
    agent: secure ? agents.httpsAgent : agents.httpAgent,
    lookup: agents.lookup,
    signal: attempt.signal,
    rejectUnauthorized: true,
    autoSelectFamily: false,
  };
  if (secure && isIP(host) === 0) options.servername = host;
  const request = (secure ? https.request : http.request)(url, options);
  return new Promise((resolve, reject) => {
    request.once("response", resolve);
    request.once("error", reject);
    if (attempt.body) request.end(attempt.body);
    else request.end();
  });
}

function toResponse(message: http.IncomingMessage): Response {
  const headers = new Headers();
  const status = message.statusCode ?? 0;
  const encoding = String(message.headers["content-encoding"] ?? "").toLowerCase();
  const empty = status === 204 || status === 205 || status === 304;
  const stream = empty ? message : decoded(message, encoding);
  const transformed = stream !== message;
  for (const [key, value] of Object.entries(message.headers)) {
    if (value === undefined) continue;
    if (transformed && (key === "content-encoding" || key === "content-length")) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else headers.append(key, value);
  }
  if (empty) {
    message.resume();
    return new Response(null, { status, headers });
  }
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
}

function decoded(message: http.IncomingMessage, encoding: string): Readable {
  if (encoding === "gzip" || encoding === "x-gzip") return message.pipe(zlib.createGunzip());
  if (encoding === "deflate") return message.pipe(zlib.createInflate());
  if (encoding === "br") return message.pipe(zlib.createBrotliDecompress());
  return message;
}

function headerRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = record[key] ? `${record[key]}, ${value}` : value;
  });
  return record;
}

function discard(message: http.IncomingMessage): void {
  message.on("error", () => undefined);
  message.resume();
  message.destroy();
}
