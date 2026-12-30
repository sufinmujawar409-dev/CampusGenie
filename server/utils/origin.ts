import type { Request } from 'express';

const CONTROL_OR_SPACE_RE = /[\s\r\n\0]/;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const PAIRED_PREVIEW_HOST_RE = /^ais-(dev|pre)-([a-z0-9-]+)\.([a-z0-9.-]+\.run\.app)$/i;

export interface OriginPolicyContext {
  allowedOrigins: readonly string[];
  serverPort?: number;
  isProduction?: boolean;
}

/**
 * Strictly parses a single HTTP/HTTPS origin header or config entry.
 * Rejects empty strings, "null", wildcards ("*"), userinfo, paths, queries,
 * fragments, and non-HTTP(S) schemes.
 */
export function parseStrictOrigin(rawOrigin: unknown): string | null {
  if (typeof rawOrigin !== 'string') return null;
  if (!rawOrigin || rawOrigin === 'null' || rawOrigin === '*') return null;
  if (CONTROL_OR_SPACE_RE.test(rawOrigin)) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname !== '/') return null;
  if (!parsed.hostname || parsed.hostname.includes('*')) return null;

  const canonical = parsed.origin;
  if (rawOrigin.toLowerCase() !== canonical.toLowerCase()) {
    return null;
  }
  return canonical;
}

/**
 * Derives ONLY the exact paired AI Studio preview/dev origin belonging to the
 * same deployment instance ID (never a wildcard or arbitrary *.run.app domain).
 */
export function derivePairedPreviewOrigin(origin: string): string | null {
  const canonical = parseStrictOrigin(origin);
  if (!canonical) return null;

  const parsed = new URL(canonical);
  if (parsed.protocol !== 'https:' || parsed.port) return null;

  const match = parsed.hostname.match(PAIRED_PREVIEW_HOST_RE);
  if (!match) return null;

  const kind = match[1].toLowerCase();
  const instanceId = match[2];
  const suffix = match[3].toLowerCase();
  if (instanceId.length < 8) return null;

  const pairedKind = kind === 'dev' ? 'pre' : 'dev';
  return `https://ais-${pairedKind}-${instanceId}.${suffix}`;
}

export function isValidHostHeaderValue(rawHost: unknown): rawHost is string {
  if (typeof rawHost !== 'string') return false;
  const trimmed = rawHost.trim();
  if (!trimmed || trimmed.includes(',') || CONTROL_OR_SPACE_RE.test(trimmed)) return false;
  if (trimmed.includes('@') || trimmed.includes('/') || trimmed.includes('*')) return false;

  try {
    const parsed = new URL(`http://${trimmed}`);
    if (!parsed.hostname) return false;
    if (parsed.host.toLowerCase() !== trimmed.toLowerCase()) return false;
    if (parsed.port) {
      const portNum = Number(parsed.port);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isSocketTrustedByProxy(req: Request): boolean {
  const trustProxyFn = req.app?.get?.('trust proxy fn');
  if (typeof trustProxyFn !== 'function') return false;
  const remoteAddr = req.socket?.remoteAddress;
  if (!remoteAddr) return false;
  try {
    return Boolean(trustProxyFn(remoteAddr, 0));
  } catch {
    return false;
  }
}

function getAllowedDeploymentHosts(allowedOrigins: readonly string[]): Set<string> {
  const hosts = new Set<string>();
  for (const origin of allowedOrigins) {
    const parsedOrigin = parseStrictOrigin(origin);
    if (!parsedOrigin) continue;
    hosts.add(new URL(parsedOrigin).host.toLowerCase());
  }
  return hosts;
}

function isValidatedHostForSameOrigin(
  candidateHost: string,
  req: Request,
  context: OriginPolicyContext,
): boolean {
  if (!isValidHostHeaderValue(candidateHost)) return false;
  const lowerHost = candidateHost.toLowerCase();

  let parsed: URL;
  try {
    parsed = new URL(`http://${lowerHost}`);
  } catch {
    return false;
  }

  // Exact host match against configured/derived deployment & preview hosts
  const allowedHosts = getAllowedDeploymentHosts(context.allowedOrigins);
  if (allowedHosts.has(lowerHost)) {
    return true;
  }

  // Exact loopback match (e.g., localhost:3000 or 127.0.0.1:<listeningPort>)
  if (LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
    const actualPort = req.socket?.localPort;
    const requestPort = parsed.port ? Number(parsed.port) : 80;
    if (actualPort && requestPort === actualPort) {
      return true;
    }
    if (!context.isProduction && context.serverPort && requestPort === context.serverPort) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the exact canonical origin (scheme://host[:port]) for same-origin comparison,
 * respecting Express `trust proxy` configuration and rejecting spoofed/arbitrary hosts.
 */
export function resolveTrustedSameOrigin(
  req: Request,
  context: OriginPolicyContext,
): string | null {
  const proxyTrusted = isSocketTrustedByProxy(req);

  let proto: 'http' | 'https' =
    req.socket && 'encrypted' in req.socket && req.socket.encrypted ? 'https' : 'http';
  if (proxyTrusted) {
    const rawForwardedProto = req.headers['x-forwarded-proto'];
    if (typeof rawForwardedProto === 'string') {
      const firstProto = rawForwardedProto.split(',')[0].trim().toLowerCase();
      if (firstProto === 'http' || firstProto === 'https') {
        proto = firstProto;
      } else {
        return null;
      }
    }
  }

  let rawHost: string | undefined;
  if (proxyTrusted && typeof req.headers['x-forwarded-host'] === 'string') {
    const forwarded = req.headers['x-forwarded-host'];
    if (forwarded.includes(',')) return null;
    rawHost = forwarded.trim();
  } else if (typeof req.headers.host === 'string') {
    rawHost = req.headers.host.trim();
  }

  if (!rawHost || !isValidatedHostForSameOrigin(rawHost, req, context)) {
    return null;
  }

  return parseStrictOrigin(`${proto}://${rawHost}`);
}

export interface CorsDecision {
  allowed: boolean;
  echoOrigin: string | null;
  reason:
    | 'MISSING_ORIGIN'
    | 'ALLOWLIST_MATCH'
    | 'EXACT_SAME_ORIGIN'
    | 'MALFORMED_ORIGIN'
    | 'UNTRUSTED_ORIGIN';
}

/**
 * Evaluates a request's Origin header against explicit allowlists (including
 * configured deployment & paired preview origins) and exact trusted same-origin matching.
 * Never returns wildcard (*), and rejects empty, "null", or malformed Origin headers.
 */
export function evaluateCorsOrigin(
  req: Request,
  context: OriginPolicyContext,
): CorsDecision {
  const rawOriginHeader = req.headers.origin;

  // Missing Origin header: allow non-browser/same-server calls without emitting CORS allow-origin headers.
  // Cookie-based state-changing CSRF protections still reject missing Origin unless X-Requested-With is set.
  if (rawOriginHeader === undefined) {
    return { allowed: true, echoOrigin: null, reason: 'MISSING_ORIGIN' };
  }

  // Reject array headers, empty strings, "null", wildcards, or non-canonical origins.
  const normalizedOrigin = parseStrictOrigin(rawOriginHeader);
  if (!normalizedOrigin) {
    return { allowed: false, echoOrigin: null, reason: 'MALFORMED_ORIGIN' };
  }

  const allowlist = new Set<string>();
  for (const candidate of context.allowedOrigins) {
    const parsed = parseStrictOrigin(candidate);
    if (parsed) allowlist.add(parsed);
  }

  if (allowlist.has(normalizedOrigin)) {
    return { allowed: true, echoOrigin: normalizedOrigin, reason: 'ALLOWLIST_MATCH' };
  }

  const sameOrigin = resolveTrustedSameOrigin(req, context);
  if (sameOrigin && sameOrigin === normalizedOrigin) {
    return { allowed: true, echoOrigin: normalizedOrigin, reason: 'EXACT_SAME_ORIGIN' };
  }

  return { allowed: false, echoOrigin: null, reason: 'UNTRUSTED_ORIGIN' };
}
