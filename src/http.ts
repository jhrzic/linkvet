import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { envVar, PRODUCT_NAME } from "./brand.js";
import type { Deps } from "./deps.js";
import { asRecord, bytesToText, USER_AGENT } from "./text.js";

export interface LimitedResponse {
  status: number;
  headers: Headers;
  bytes: Uint8Array;
  text: string;
  url: string;
  /** True when the body was longer than maxBytes. */
  truncated: boolean;
}

const MAX_BODY = 200_000;

const LOOKUP_TTL_MS = 4 * 60 * 60 * 1000;

type LookupOptions = {
  headers: { accept: string };
  maxBytes?: number;
  redirect?: RequestInit["redirect"];
  validate?: (json: Record<string, unknown>) => boolean;
  bypassCache?: boolean;
};

// Only public RDAP and registry GETs opt into the disk cache.
export async function fetchCachedJson(
  url: string,
  deps: Deps,
  options: LookupOptions,
): Promise<Pick<LimitedResponse, "status" | "text">> {
  const { validate, ...request } = options;
  const cacheOverride = deps.env[envVar("CACHE_DIR")];
  if (cacheOverride === "") return fetchLimited(url, deps, request);
  const xdg = deps.env.XDG_CACHE_HOME;
  const dir = cacheOverride ?? join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".cache"), PRODUCT_NAME);
  const maxBytes = options.maxBytes ?? MAX_BODY;
  const key = createHash("sha256")
    .update(JSON.stringify([url, options.headers.accept, maxBytes, options.redirect ?? "manual"]))
    .digest("hex");
  const path = join(dir, `${key}.json`);
  let cacheWritable = false;
  if (!options.bypassCache) {
    try {
      await ensurePrivateCacheDir(dir);
      cacheWritable = true;
      const entry = asRecord(parseJson(await readFile(path, "utf8")));
      const age = typeof entry?.savedAt === "number" ? deps.now().getTime() - entry.savedAt : NaN;
      if (age >= 0 && age < LOOKUP_TTL_MS && typeof entry?.text === "string" && isCacheableJson(entry.text, validate)) {
        return { status: 200, text: entry.text };
      }
      await rm(path, { force: true });
    } catch {
      // Missing, unreadable, or corrupt entries fall back to the network.
      await rm(path, { force: true }).catch(() => undefined);
    }
  }

  const response = await fetchLimited(url, deps, request);
  if (
    cacheWritable &&
    response.status === 200 &&
    response.bytes.byteLength < maxBytes &&
    isCacheableJson(response.text, validate)
  ) {
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify({ savedAt: deps.now().getTime(), text: response.text }), {
        mode: 0o600,
        flag: "wx",
      });
      // Publish the whole response at once, even when multiple runs share the cache.
      await rename(temp, path);
    } catch {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }
  return response;
}

async function ensurePrivateCacheDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

function isCacheableJson(text: string, validate: LookupOptions["validate"]): boolean {
  try {
    const json = asRecord(parseJson(text));
    return json !== null && (validate?.(json) ?? true);
  } catch {
    return false;
  }
}

export async function fetchLimited(
  url: string,
  deps: Deps,
  init: RequestInit & { headers?: Record<string, string>; maxBytes?: number } = {},
): Promise<LimitedResponse> {
  const { maxBytes = MAX_BODY, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (!headers.has("user-agent")) headers.set("user-agent", USER_AGENT);
  if (!headers.has("accept")) headers.set("accept", "application/json, text/plain, text/html;q=0.9, */*;q=0.1");
  const response = await deps.fetch(url, {
    ...rest,
    headers,
    redirect: rest.redirect ?? "manual",
    signal: rest.signal ?? AbortSignal.timeout(deps.timeoutMs),
  });
  const { bytes, truncated } = await readLimited(response, maxBytes);
  return {
    status: response.status,
    headers: response.headers,
    bytes,
    text: bytesToText(bytes),
    url,
    truncated,
  };
}

async function readLimited(response: Response, max: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) {
    const declared = contentLength(response);
    return { bytes: new Uint8Array(), truncated: declared !== undefined && declared > 0 };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    if (value.byteLength + total > max) truncated = true;
    const slice = value.byteLength + total > max ? value.slice(0, max - total) : value;
    chunks.push(slice);
    total += slice.byteLength;
    if (total >= max) {
      if (!truncated) {
        const extra = await reader.read().catch(() => ({ done: true as const, value: undefined }));
        truncated = extra.done !== true && (extra.value?.byteLength ?? 0) > 0;
      }
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const declared = contentLength(response);
  if (declared !== undefined && declared > total) truncated = true;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes: out, truncated };
}

function contentLength(response: Response): number | undefined {
  const raw = response.headers.get("content-length");
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function parseJson(text: string): unknown {
  if (!text.trim()) return null;
  return JSON.parse(text) as unknown;
}
