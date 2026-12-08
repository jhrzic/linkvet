import type { Deps } from "../src/deps.js";
import { defaultDeps } from "../src/deps.js";

export const NOW = new Date("2026-06-01T00:00:00.000Z");

export function testDeps(overrides: Partial<Deps> = {}): Deps {
  return defaultDeps({
    now: () => NOW,
    resolveHost: async () => ["1.1.1.1"],
    inspectTls: async () => ({
      authorized: true,
      validFrom: "Jan  1 00:00:00 2024 GMT",
      validTo: "Jan  1 00:00:00 2027 GMT",
      issuer: "Example CA",
      subjectCn: "example.com",
    }),
    timeoutMs: 2000,
    ...overrides,
    env: { LINKVET_CACHE_DIR: "", ...overrides.env },
  });
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function textResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain", ...headers },
  });
}

export interface GithubFixture {
  repo: Record<string, unknown>;
  user: Record<string, unknown>;
  readmeText: string;
  readmeHtmlUrl: string;
  branch?: string;
  tree: { path: string; type: string; size?: number }[];
  /** When true, the Git tree response is marked truncated. */
  truncated?: boolean;
  stargazers: Record<string, unknown>[];
  contributors: Record<string, unknown>[];
  releases: Record<string, unknown>[];
  rawFiles: Record<string, string>;
  parentRawFiles?: Record<string, string>;
}

export function githubRouter(fixture: GithubFixture): typeof fetch {
  const fullName = String(fixture.repo.full_name);
  const [owner, repo] = fullName.split("/") as [string, string];
  const apiRepo = `/repos/${owner}/${repo}`;
  const branch = fixture.branch ?? "main";
  return async (input) => {
    const url = toUrl(input);
    if (url.hostname === "api.github.com" && url.pathname === apiRepo) return jsonResponse(fixture.repo);
    if (url.hostname === "api.github.com" && url.pathname === `/users/${owner}`) return jsonResponse(fixture.user);
    if (url.hostname === "api.github.com" && url.pathname === `${apiRepo}/readme`) {
      return jsonResponse({
        encoding: "base64",
        content: Buffer.from(fixture.readmeText, "utf8").toString("base64"),
        html_url: fixture.readmeHtmlUrl,
      });
    }
    if (url.hostname === "api.github.com" && url.pathname === `${apiRepo}/git/trees/${branch}`) {
      return jsonResponse({ truncated: fixture.truncated ?? false, tree: fixture.tree });
    }
    if (url.hostname === "api.github.com" && url.pathname === `${apiRepo}/stargazers`) {
      return jsonResponse(fixture.stargazers.map((user) => ({ starred_at: "2024-01-01T00:00:00Z", user })));
    }
    if (url.hostname === "api.github.com" && url.pathname === `${apiRepo}/contributors`) return jsonResponse(fixture.contributors);
    if (url.hostname === "api.github.com" && url.pathname === `${apiRepo}/releases`) return jsonResponse(fixture.releases);
    if (url.hostname === "raw.githubusercontent.com") {
      const parts = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
      const key = `${parts[0]}/${parts[1]}`;
      const file = parts.slice(3).join("/");
      const table = key === fullName ? fixture.rawFiles : fixture.parentRawFiles ?? {};
      if (file in table) return textResponse(table[file] ?? "");
      return textResponse("missing", 404);
    }
    throw new Error(`unexpected GitHub fetch ${url.href}`);
  };
}

export function toUrl(input: RequestInfo | URL): URL {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
}

export function repeatA(length: number): string {
  return "A".repeat(length);
}
