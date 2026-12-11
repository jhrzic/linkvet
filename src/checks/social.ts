import type { Deps } from "../deps.js";
import { parseJson } from "../http.js";
import { classifyConnectError } from "../ssrf.js";
import { asString, asRecord, extractHttpUrls, USER_AGENT } from "../text.js";

export type SocialNetwork = "youtube" | "tiktok" | "instagram";

export interface SocialLookupContext {
  fetch: typeof fetch;
  timeoutMs: number;
}

export interface SocialMetadata {
  provider: string;
  title?: string;
  authorName?: string;
  authorUrl?: string;
  caption?: string;
  links: string[];
  notes: string[];
  limitations: string[];
  /** Set when the metadata host was refused because it is not a public address. */
  blocked?: string;
}

/** What a refused oEmbed could not verify, and how to try again. The address was not fetched. */
export function metadataRefusalText(provider: string, why: string): string {
  return `${provider} public metadata could not be verified because ${why}. That address was not fetched. Check this link again on a normal network, without a VPN or proxy.`;
}

/**
 * Public-metadata provider. Implementations must not log in, follow, comment,
 * post, or read private messages. See CONTRIBUTING.md.
 */
export interface SocialProvider {
  id: string;
  matches(url: URL): boolean;
  lookup(url: URL, ctx: SocialLookupContext): Promise<SocialMetadata>;
}

const builtins: SocialProvider[] = [];
const extras: SocialProvider[] = [];

export function registerSocialProvider(provider: SocialProvider): void {
  extras.push(provider);
}

export function listSocialProviders(): readonly SocialProvider[] {
  return [...extras, ...builtins];
}

export function resetExtraSocialProviders(): void {
  extras.length = 0;
}

export function providerFor(url: URL): SocialProvider | undefined {
  return listSocialProviders().find((provider) => {
    try {
      return provider.matches(url);
    } catch {
      return false;
    }
  });
}

function hostIs(url: URL, hosts: string[]): boolean {
  return hosts.includes(url.hostname.toLowerCase());
}

async function oEmbed(endpoint: string, page: URL, ctx: SocialLookupContext, provider: string): Promise<SocialMetadata> {
  const limitations = [
    `${provider} v0.1 reads public oEmbed metadata only. Captions and comments are not available without a platform login, which this tool will not do.`,
  ];
  try {
    const response = await ctx.fetch(endpoint, {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(ctx.timeoutMs),
      redirect: "follow",
    });
    if (!response.ok) {
      return {
        provider,
        links: extractHttpUrls(page.toString()),
        notes: [`${provider} oEmbed returned HTTP ${response.status}.`],
        limitations,
      };
    }
    const json = asRecord(parseJson(await response.text()));
    const title = asString(json?.title);
    const authorName = asString(json?.author_name);
    const authorUrl = asString(json?.author_url);
    const text = [title, authorName, authorUrl, page.toString()].filter(Boolean).join("\n");
    return {
      provider,
      title,
      authorName,
      authorUrl,
      links: extractHttpUrls(text),
      notes: [],
      limitations,
    };
  } catch (err) {
    const failure = classifyConnectError(err);
    // A DNS failure is a failed check. A refused address is not: the pasted link is still reported.
    if (failure.kind === "lookup") throw err;
    const refused = failure.kind === "non-public";
    const detail = refused
      ? metadataRefusalText(provider, failure.message)
      : `${provider} oEmbed failed: ${err instanceof Error ? err.message : String(err)}`;
    return {
      provider,
      links: extractHttpUrls(page.toString()),
      notes: [detail],
      limitations,
      blocked: refused ? failure.message : undefined,
    };
  }
}

const youtube: SocialProvider = {
  id: "youtube-oembed",
  matches: (url) => hostIs(url, ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be", "youtube-nocookie.com"]),
  lookup: (url, ctx) => oEmbed(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url.toString())}`, url, ctx, "YouTube"),
};

const tiktok: SocialProvider = {
  id: "tiktok-oembed",
  matches: (url) => hostIs(url, ["tiktok.com", "www.tiktok.com", "vm.tiktok.com", "m.tiktok.com"]),
  lookup: (url, ctx) => oEmbed(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url.toString())}`, url, ctx, "TikTok"),
};

const instagram: SocialProvider = {
  id: "instagram-public",
  matches: (url) => hostIs(url, ["instagram.com", "www.instagram.com"]),
  lookup: async (url) => ({
    provider: "Instagram",
    links: extractHttpUrls(url.toString()),
    notes: [],
    limitations: [
      "Instagram oEmbed requires a Facebook application token. v0.1 does not log in, follow, comment, or read DMs. Only URLs already present in the link you pasted were extracted.",
    ],
  }),
};

builtins.push(youtube, tiktok, instagram);

export async function lookupSocial(url: string, deps: Deps): Promise<SocialMetadata & { childLinks: string[] }> {
  const parsed = new URL(url);
  const provider = providerFor(parsed);
  if (!provider) {
    return {
      provider: "unknown",
      links: extractHttpUrls(url),
      childLinks: [],
      notes: ["No public social provider matched this URL."],
      limitations: ["Social metadata plugins only run for known public hosts."],
    };
  }
  const metadata = await provider.lookup(parsed, { fetch: deps.fetch, timeoutMs: deps.timeoutMs });
  const own = parsed.hostname;
  const childLinks = metadata.links.filter((link) => {
    try {
      return new URL(link).hostname !== own && link !== parsed.toString();
    } catch {
      return false;
    }
  });
  return { ...metadata, childLinks };
}
