import { damerauLevenshtein } from "./levenshtein.js";
export const POPULAR_NPM = [
    "react", "react-dom", "react-router", "react-router-dom", "vue", "vue-router", "pinia", "svelte", "next", "nuxt",
    "vite", "webpack", "rollup", "esbuild", "typescript", "tsx", "ts-node", "lodash", "underscore", "express", "fastify",
    "koa", "hono", "axios", "node-fetch", "got", "moment", "dayjs", "date-fns", "rxjs", "zod", "joi", "commander",
    "chalk", "picocolors", "debug", "semver", "glob", "rimraf", "fs-extra", "uuid", "nanoid", "dotenv", "cross-env",
    "eslint", "prettier", "vitest", "jest", "mocha", "chai", "sinon", "nodemon", "prisma", "drizzle-orm", "openai", "babel-cli",
    "tailwindcss", "postcss", "autoprefixer", "jquery", "bootstrap", "socket.io", "mongoose", "redis", "ioredis",
    "mysql2", "sequelize", "typeorm", "passport", "jsonwebtoken", "bcrypt", "argon2", "sharp", "multer", "cors",
    "helmet", "morgan", "winston", "pino", "yaml", "js-yaml", "marked", "core-js", "tslib", "redux", "lucide-react",
    "clsx", "tailwind-merge", "body-parser", "cookie-parser", "minimist", "yargs", "inquirer", "execa", "shelljs",
    "puppeteer", "playwright", "electron", "ws", "pg", "etcd3", "@anthropic-ai/sdk", "@modelcontextprotocol/sdk",
    "next-auth", "class-variance-authority", "react-hook-form", "zustand", "tanstack-query", "@tanstack/react-query",
    "express-rate-limit", "cheerio", "node-gyp", "bindings", "prebuild-install", "semver", "tar", "pacote",
    "baileys", "@whiskeysockets/baileys",
];
export const POPULAR_PYPI = [
    "requests", "urllib3", "numpy", "pandas", "scipy", "matplotlib", "seaborn", "scikit-learn", "tensorflow", "torch",
    "flask", "django", "fastapi", "pydantic", "uvicorn", "gunicorn", "celery", "redis", "boto3", "botocore",
    "s3transfer", "pip", "setuptools", "wheel", "black", "flake8", "pytest", "tox", "sphinx", "jinja2", "markupsafe",
    "werkzeug", "click", "rich", "typer", "httpx", "aiohttp", "beautifulsoup4", "lxml", "pillow", "cryptography",
    "pycryptodome", "paramiko", "pyyaml", "python-dotenv", "sqlalchemy", "alembic", "psycopg", "psycopg2",
    "djangorestframework", "scrapy", "selenium", "playwright", "openai", "anthropic", "langchain", "transformers",
    "huggingface-hub", "tqdm", "loguru", "sentry-sdk", "stripe", "twilio", "virtualenv", "poetry",
];
const SEGMENT_BLOCK = new Set([
    "react", "vue", "next", "jest", "axios", "chalk", "debug", "glob", "joi", "koa", "zod", "mocha", "redux",
    "sharp", "cors", "tar", "got", "eslint", "prettier", "vitest", "lodash", "moment", "dayjs", "semver",
    "nanoid", "dotenv", "uuid", "express", "webpack", "rollup", "esbuild", "electron", "requests", "numpy",
    "pandas", "flask", "django", "pytest", "click", "rich", "typer", "httpx", "boto3", "wheel", "black",
    "openai", "stripe", "poetry", "selenium", "sqlalchemy",
]);
const GLUED_NAMES = new Set(["baileys"]);
/** Malicious lookalikes are usually removed within days or months, so a name that is still up after this long is not one. */
const LONG_ESTABLISHED_DAYS = 5 * 365;
/**
 * `takenDown`: the registry replaced the package with a security placeholder, so its age says nothing good.
 * `fiveYearRule`: age alone is enough after five years. Only npm uses it, because only npm was measured.
 */
export function typosquatWeight(distance, ageDays, versionCount, options = {}) {
    const close = distance === 1;
    if (ageDays === undefined || options.takenDown)
        return close ? 50 : 30;
    const established = (ageDays >= 180 && versionCount >= 8) || (options.fiveYearRule === true && ageDays >= LONG_ESTABLISHED_DAYS);
    if (established)
        return close ? 15 : 10;
    return close ? 50 : 30;
}
export function findImpersonation(name, popular) {
    const normalized = name.toLowerCase();
    const unscoped = normalized.startsWith("@") ? (normalized.split("/")[1] ?? normalized) : normalized;
    if (!unscoped || popular.includes(normalized) || popular.includes(unscoped))
        return null;
    const segments = unscoped.split(/[-_./]+/).filter(Boolean);
    for (const entry of popular) {
        const form = (entry.includes("/") ? entry.split("/")[1] : entry) ?? entry;
        if (form.length < 7 || SEGMENT_BLOCK.has(form))
            continue;
        if (segments.length > 1 && segments[segments.length - 1] === form)
            return { popular: entry };
        if (GLUED_NAMES.has(form) && unscoped !== form && unscoped.endsWith(form) && !unscoped.includes("-"))
            return { popular: entry };
    }
    return null;
}
export function findVowelFreeToken(name) {
    const normalized = name.toLowerCase();
    const unscoped = normalized.startsWith("@") ? (normalized.split("/")[1] ?? "") : normalized;
    for (const token of unscoped.split(/[^a-z0-9]+/)) {
        if (token.length >= 8 && !/[aeiou]/.test(token) && /[a-z]/.test(token))
            return token;
    }
    return null;
}
const letterMasks = new Map();
/** One bit per letter in the word. Each edit changes at most two bits. */
function letterMask(word) {
    let mask = 0;
    for (let i = 0; i < word.length; i += 1)
        mask |= 1 << (word.charCodeAt(i) & 31);
    return mask;
}
/** True when the letters alone show that two words are more than two edits apart. Cheap, and never wrong. */
function clearlyDifferent(candidateMask, form) {
    let formMask = letterMasks.get(form);
    if (formMask === undefined) {
        formMask = letterMask(form);
        letterMasks.set(form, formMask);
    }
    let bits = candidateMask ^ formMask;
    let count = 0;
    while (bits !== 0 && count <= 4) {
        bits &= bits - 1;
        count += 1;
    }
    return count > 4;
}
export function findTyposquat(name, popular) {
    const normalized = name.toLowerCase();
    if (popular.includes(normalized))
        return null;
    const unscoped = normalized.startsWith("@") ? (normalized.split("/")[1] ?? normalized) : normalized;
    if (!unscoped || popular.includes(unscoped))
        return null;
    const candidates = unscoped === normalized || unscoped.length < 6 ? [normalized] : [unscoped, normalized];
    let best = null;
    for (const candidate of candidates) {
        if (candidate.length < 4)
            continue;
        const mask = letterMask(candidate);
        for (const entry of popular) {
            const forms = entry.includes("/") ? [entry, entry.split("/")[1] ?? entry] : [entry];
            for (const form of forms) {
                if (form.length < 4)
                    continue;
                if (Math.abs(candidate.length - form.length) > 2)
                    continue;
                if (clearlyDifferent(mask, form))
                    continue;
                const distance = damerauLevenshtein(candidate, form, 2);
                if (distance === 0)
                    continue;
                const close = distance === 1 || (distance === 2 && form.length >= 8);
                if (!close)
                    continue;
                if (!best || distance < best.distance)
                    best = { popular: entry, distance, compared: candidate };
            }
        }
    }
    return best;
}
