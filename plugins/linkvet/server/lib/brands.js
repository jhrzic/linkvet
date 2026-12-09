import { domainToUnicode } from "node:url";
import { isIP } from "node:net";
import { damerauLevenshtein } from "./levenshtein.js";
const CONFUSABLES = {
    "0": "o",
    "1": "l",
    "3": "e",
    "5": "s",
    "7": "t",
    "@": "a",
    $: "s",
    а: "a",
    е: "e",
    о: "o",
    р: "p",
    с: "c",
    у: "y",
    х: "x",
    і: "i",
    ї: "i",
    ѕ: "s",
    һ: "h",
    ј: "j",
    ο: "o",
    ν: "v",
    τ: "t",
    ρ: "p",
};
const GENERIC_LABELS = new Set([
    "www",
    "mail",
    "smtp",
    "imap",
    "api",
    "cdn",
    "app",
    "apps",
    "static",
    "assets",
    "img",
    "image",
    "images",
    "login",
    "secure",
    "account",
    "accounts",
    "auth",
    "signin",
    "signup",
    "support",
    "help",
    "docs",
    "blog",
    "shop",
    "store",
    "billing",
    "payment",
    "update",
    "verify",
    "user",
    "users",
    "admin",
    "portal",
    "dashboard",
    "online",
    "official",
    "free",
    "download",
    "files",
    "drive",
    "cloud",
    "web",
    "site",
    "page",
    "home",
]);
const MULTI_TLDS = ["co.uk", "org.uk", "ac.uk", "com.au", "net.au", "co.jp", "com.br", "com.mx", "co.nz", "co.za", "com.sg", "co.in", "com.tr", "co.kr"];
const INFRA_SUFFIXES = [
    "amazonaws.com",
    "cloudfront.net",
    "googleapis.com",
    "gstatic.com",
    "azurewebsites.net",
    "blob.core.windows.net",
    "akamaihd.net",
    "windows.net",
    "doubleclick.net",
    "googlevideo.com",
    "herokuapp.com",
    "glitch.me",
    "repl.co",
    "fly.dev",
    "web.app",
    "firebaseapp.com",
];
function label(text, contains = text.length >= 6) {
    return { text, contains };
}
export const BRANDS = [
    { name: "GitHub", domains: ["github.com", "github.dev", "githubassets.com", "githubstatus.com", "githubusercontent.com"], shared: ["github.io"], labels: [label("github")] },
    { name: "GitLab", domains: ["gitlab.com"], labels: [label("gitlab")] },
    { name: "Bitbucket", domains: ["bitbucket.org"], labels: [label("bitbucket")] },
    { name: "Google", domains: ["google.com", "google.co.uk", "google.de", "google.fr", "google.ca", "google.com.au", "gmail.com", "google-analytics.com", "googletagmanager.com", "googletagservices.com", "googleadservices.com", "googlesyndication.com", "googledomains.com", "blogger.com", "withgoogle.com"], shared: ["googleusercontent.com"], labels: [label("google"), label("gmail")] },
    { name: "Microsoft", domains: ["microsoft.com", "microsoftonline.com", "office.com", "office.net", "office365.com", "live.com", "outlook.com", "azure.com", "windows.com", "sharepoint.com", "sharepointonline.com", "msftauth.net"], labels: [label("microsoft"), label("office365"), label("outlook")] },
    { name: "Apple", domains: ["apple.com", "icloud.com", "apple-dns.net", "cdn-apple.com", "mzstatic.com"], labels: [label("apple", false), label("icloud")] },
    { name: "npm", domains: ["npmjs.com", "npmjs.org"], labels: [label("npmjs")] },
    { name: "PyPI", domains: ["pypi.org", "python.org", "pythonhosted.org"], labels: [label("pypi", false), label("python", false)] },
    { name: "Anthropic", domains: ["anthropic.com", "claude.ai"], labels: [label("anthropic"), label("claude", false)] },
    { name: "OpenAI", domains: ["openai.com", "chatgpt.com"], labels: [label("openai"), label("chatgpt")] },
    { name: "Cursor", domains: ["cursor.com", "cursor.sh"], labels: [label("cursor", false)] },
    { name: "Vercel", domains: ["vercel.com"], shared: ["vercel.app"], labels: [label("vercel")] },
    { name: "Netlify", domains: ["netlify.com"], shared: ["netlify.app"], labels: [label("netlify")] },
    { name: "Cloudflare", domains: ["cloudflare.com", "cloudflare.net", "cloudflareinsights.com"], shared: ["pages.dev", "workers.dev"], labels: [label("cloudflare")] },
    { name: "Amazon", domains: ["amazon.com", "amazon.co.uk", "amazon.de", "amazon.co.jp", "amazon.fr", "amazon.ca", "amazon.dev", "amazonvideo.com", "media-amazon.com"], labels: [label("amazon")] },
    { name: "PayPal", domains: ["paypal.com", "paypal.co.uk", "paypal.com.au"], labels: [label("paypal")] },
    { name: "Stripe", domains: ["stripe.com"], labels: [label("stripe", false)] },
    { name: "MetaMask", domains: ["metamask.io"], labels: [label("metamask")] },
    { name: "Binance", domains: ["binance.com"], labels: [label("binance")] },
    { name: "Coinbase", domains: ["coinbase.com"], labels: [label("coinbase")] },
    { name: "Discord", domains: ["discord.com", "discord.gg", "discordapp.com"], labels: [label("discord")] },
    { name: "Telegram", domains: ["telegram.org", "t.me", "telegram.me"], labels: [label("telegram")] },
    { name: "TikTok", domains: ["tiktok.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokv.com"], labels: [label("tiktok")] },
    { name: "Instagram", domains: ["instagram.com", "cdninstagram.com"], labels: [label("instagram")] },
    { name: "YouTube", domains: ["youtube.com", "youtu.be", "youtube-nocookie.com"], labels: [label("youtube")] },
    { name: "Facebook", domains: ["facebook.com", "facebook.net", "fb.com", "fbcdn.net", "meta.com"], labels: [label("facebook")] },
    { name: "Docker", domains: ["docker.com"], labels: [label("docker")] },
    { name: "Hugging Face", domains: ["huggingface.co"], labels: [label("huggingface")] },
    { name: "Supabase", domains: ["supabase.com", "supabase.co"], labels: [label("supabase")] },
    { name: "Node.js", domains: ["nodejs.org"], labels: [label("nodejs")] },
    { name: "Wikipedia", domains: ["wikipedia.org", "wikimedia.org"], labels: [label("wikipedia")] },
    { name: "Dropbox", domains: ["dropbox.com"], labels: [label("dropbox")] },
    { name: "Slack", domains: ["slack.com"], labels: [label("slack", false)] },
    { name: "Zoom", domains: ["zoom.us", "zoom.com"], labels: [label("zoom", false)] },
    { name: "Adobe", domains: ["adobe.com", "adobe.io"], labels: [label("adobe", false)] },
    { name: "Spotify", domains: ["spotify.com"], labels: [label("spotify")] },
    { name: "Netflix", domains: ["netflix.com"], labels: [label("netflix")] },
    { name: "Twitter", domains: ["twitter.com", "x.com"], labels: [label("twitter")] },
    { name: "LinkedIn", domains: ["linkedin.com"], labels: [label("linkedin")] },
    { name: "WhatsApp", domains: ["whatsapp.com"], labels: [label("whatsapp")] },
    { name: "Steam", domains: ["steampowered.com", "steamcommunity.com"], labels: [label("steampowered"), label("steamcommunity")] },
];
export function foldConfusables(input) {
    const stripped = input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    let out = "";
    for (const char of stripped) {
        const mapped = CONFUSABLES[char];
        if (mapped)
            out += mapped;
        else if (/[a-z0-9.-]/.test(char))
            out += char;
    }
    return out;
}
export function sharedHostSuffix(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, "");
    const suffixes = [
        ...INFRA_SUFFIXES,
        ...BRANDS.flatMap((brand) => brand.shared ?? []),
    ].sort((a, b) => b.length - a.length);
    return suffixes.find((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}
export function isOfficialHost(host) {
    for (const brand of BRANDS) {
        for (const domain of brand.domains) {
            if (host === domain || host.endsWith(`.${domain}`))
                return true;
        }
    }
    return false;
}
function labelsToCheck(host) {
    const suffixes = [...INFRA_SUFFIXES, ...BRANDS.flatMap((brand) => brand.shared ?? [])].sort((a, b) => b.length - a.length);
    const suffix = suffixes.find((item) => host === item || host.endsWith(`.${item}`));
    let userPart = host;
    if (suffix) {
        userPart = host === suffix ? "" : host.slice(0, host.length - suffix.length - 1);
    }
    else {
        const multi = MULTI_TLDS.find((item) => host === item || host.endsWith(`.${item}`));
        const drop = multi ? multi.split(".").length : 1;
        userPart = host.split(".").slice(0, -drop).join(".");
    }
    return userPart
        .split(/[.-]/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 4 && !GENERIC_LABELS.has(part));
}
function brandAtBoundary(value, brand) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(value);
}
function matchLabel(value) {
    let best = null;
    for (const brand of BRANDS) {
        for (const spec of brand.labels) {
            let hit = null;
            if (value === spec.text) {
                hit = {
                    brand: brand.name,
                    label: value,
                    weight: 60,
                    detail: `“${value}” matches the ${brand.name} name but this host is not an official ${brand.name} domain`,
                };
            }
            else {
                const distance = damerauLevenshtein(value, spec.text, 2);
                if (spec.text.length >= 6 && distance === 1) {
                    hit = {
                        brand: brand.name,
                        label: value,
                        weight: 60,
                        detail: `“${value}” is one edit from “${spec.text}” (${brand.name})`,
                    };
                }
                else if (spec.text.length >= 8 && distance === 2 && Math.abs(value.length - spec.text.length) <= 2) {
                    hit = {
                        brand: brand.name,
                        label: value,
                        weight: 40,
                        detail: `“${value}” is two edits from “${spec.text}” (${brand.name})`,
                    };
                }
                else if (spec.contains && brandAtBoundary(value, spec.text)) {
                    hit = {
                        brand: brand.name,
                        label: value,
                        weight: 45,
                        detail: `“${value}” contains the ${brand.name} name`,
                    };
                }
            }
            if (hit && (!best || hit.weight > best.weight))
                best = hit;
        }
    }
    return best;
}
export function detectLookalike(hostname) {
    const raw = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
    if (!raw || isIP(raw))
        return null;
    const unicode = domainToUnicode(raw).toLowerCase();
    if (isOfficialHost(unicode))
        return null;
    const folded = foldConfusables(unicode);
    let best = null;
    for (const candidate of labelsToCheck(folded)) {
        const hit = matchLabel(candidate);
        if (hit && (!best || hit.weight > best.weight))
            best = hit;
    }
    return best;
}
export function isPunycode(hostname) {
    return hostname.toLowerCase().split(".").some((label) => label.startsWith("xn--"));
}
