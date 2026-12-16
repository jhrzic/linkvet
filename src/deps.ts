import tls from "node:tls";
import { fileURLToPath } from "node:url";

import { errorMessage } from "./errors.js";
import { createPinnedFetch } from "./pinned-fetch.js";
import { rulesDirOverride } from "./runtime-config.js";
import { assertPublicLiteral, classifyConnectError, createPinnedLookup, defaultResolveHost, normalizeHost } from "./ssrf.js";

export interface TlsInspection {
  authorized: boolean;
  authorizationError?: string;
  validFrom?: string;
  validTo?: string;
  issuer?: string;
  subjectCn?: string;
  connectError?: boolean;
}

export interface Deps {
  fetch: typeof fetch;
  now: () => Date;
  /** The signal, when given, aborts the lookup; callers must not rely on it being honoured. */
  resolveHost: (hostname: string, signal?: AbortSignal) => Promise<string[]>;
  /** The signal, when given, cancels the probe and destroys its socket. */
  inspectTls: (hostname: string, signal?: AbortSignal) => Promise<TlsInspection>;
  env: NodeJS.ProcessEnv;
  rulesDir: string;
  timeoutMs: number;
}

export function defaultRulesDir(): string {
  return fileURLToPath(new URL("../rules", import.meta.url));
}

type TlsConnect = (options: tls.ConnectionOptions) => tls.TLSSocket;

const ABORTED: TlsInspection = { authorized: false, authorizationError: "aborted", connectError: true };

/**
 * Opens one TLS connection to read the certificate. The probe settles exactly
 * once: on the handshake, an error, `timeoutMs` (a hard limit, not only an idle
 * timeout), or `signal` aborting. Every path except the handshake destroys the
 * socket at once; the handshake path ends it. Events after settling are ignored.
 */
export function defaultInspectTls(
  hostname: string,
  timeoutMs: number,
  resolveHost: (hostname: string, signal?: AbortSignal) => Promise<string[]> = defaultResolveHost,
  signal?: AbortSignal,
  connect: TlsConnect = tls.connect,
): Promise<TlsInspection> {
  if (signal?.aborted) return Promise.resolve({ ...ABORTED });
  try {
    assertPublicLiteral(hostname);
  } catch (err) {
    const failure = classifyConnectError(err);
    return Promise.resolve({
      authorized: false,
      authorizationError: failure.message,
      connectError: true,
    });
  }
  const host = normalizeHost(hostname);
  const lookup = createPinnedLookup((name) => resolveHost(name, signal));
  return new Promise((resolve) => {
    let settled = false;
    let socket: tls.TLSSocket | undefined;
    const cleanup = () => {
      clearTimeout(hardTimer);
      signal?.removeEventListener("abort", onAbort);
    };
    const done = (value: TlsInspection, destroy: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (destroy) socket?.destroy();
      resolve(value);
    };
    const onAbort = () => done({ ...ABORTED }, true);
    const hardTimer = setTimeout(() => done({ authorized: false, authorizationError: "timeout", connectError: true }, true), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      socket = connect({
        host,
        port: 443,
        servername: host,
        lookup,
        // Deliberate, and unchanged from main: the probe sends no data and only reads the
        // certificate, so an expired or self-signed one can be reported (socket.authorized
        // and authorizationError below) instead of ending the check with an error.
        rejectUnauthorized: false,
        timeout: timeoutMs,
      });
    } catch (err) {
      done({ authorized: false, authorizationError: errorMessage(err), connectError: true }, false);
      return;
    }
    socket.once("secureConnect", () => {
      if (settled || !socket) return;
      const cert = socket.getPeerCertificate();
      const issuer = cert.issuer?.O;
      const subjectCn = cert.subject?.CN;
      done({
        authorized: socket.authorized,
        authorizationError: socket.authorized ? undefined : String(socket.authorizationError ?? "unauthorized"),
        validFrom: cert.valid_from,
        validTo: cert.valid_to,
        issuer: typeof issuer === "string" ? issuer : undefined,
        subjectCn: typeof subjectCn === "string" ? subjectCn : undefined,
      }, false);
      socket.end();
      // A peer that never answers the close must not hold the socket open.
      socket.setTimeout(1_000, () => socket?.destroy());
    });
    socket.on("error", (err) => done({ authorized: false, authorizationError: err.message, connectError: true }, true));
    socket.once("timeout", () => done({ authorized: false, authorizationError: "timeout", connectError: true }, true));
  });
}

export function defaultDeps(overrides: Partial<Deps> = {}): Deps {
  const env = overrides.env ?? process.env;
  const timeoutMs = overrides.timeoutMs ?? 12_000;
  const resolveHost = overrides.resolveHost ?? defaultResolveHost;
  return {
    fetch: overrides.fetch ?? createPinnedFetch(resolveHost),
    now: overrides.now ?? (() => new Date()),
    resolveHost,
    inspectTls: overrides.inspectTls ?? ((host, signal) => defaultInspectTls(host, timeoutMs, resolveHost, signal)),
    env,
    rulesDir: overrides.rulesDir ?? (rulesDirOverride(env) || defaultRulesDir()),
    timeoutMs,
  };
}
