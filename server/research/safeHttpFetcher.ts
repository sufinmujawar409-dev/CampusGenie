import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';

export const ALLOWED_OFFICIAL_HOSTS = ['rcub.ac.in', 'klebcagokak.com'] as const;
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB cap
const ROBOTS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MIN_HOST_DELAY_MS = 1_000; // gentle rate limit per host
const USER_AGENT = 'CampusGenieResearchMonitor/1.0 (+official-source-verification)';

const PROHIBITED_HOST_NAMES = new Set([
  '0.0.0.0', '::', 'metadata', 'metadata.goog', 'metadata.google.internal', 'instance-data',
]);

function isProhibitedScannerIp(ipRaw: string): boolean {
  const normalized = ipRaw.trim().toLowerCase().replace(/^\\[|\\]$/g, '');
  if (!normalized || PROHIBITED_HOST_NAMES.has(normalized)) return true;
  const ipv4Candidate = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(ipv4Candidate)) {
    const parts = ipv4Candidate.split('.').map(Number);
    if (parts[0] === 0 || (parts[0] === 169 && parts[1] === 254)) return true;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
    if (normalized.startsWith('::ffff:a9fe:') || normalized.startsWith('::ffff:0:')) return true;
  }
  return false;
}

export interface SafeFetchRequest {
  url: string;
  ifNoneMatch?: string | null;
  ifModifiedSince?: string | null;
}

export interface SafeFetchResult {
  finalUrl: string;
  httpStatus: number;
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
  contentHash: string | null;
  pageTitle: string | null;
  excerpt: string | null;
  discoveredPdfUrls: string[];
  bodySkippedReason?: string | null;
}

export class ResearchFetchError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_URL'
      | 'HOST_NOT_ALLOWED'
      | 'PROHIBITED_IP'
      | 'REDIRECT_BLOCKED'
      | 'ROBOTS_DISALLOWED'
      | 'HTTP_ERROR'
      | 'TIMEOUT'
      | 'BODY_TOO_LARGE'
      | 'NETWORK_ERROR',
    message: string,
  ) {
    super(message);
    this.name = 'ResearchFetchError';
  }
}

export type SafeFetchFunction = (req: SafeFetchRequest) => Promise<SafeFetchResult>;

const robotsCache = new Map<string, { fetchedAtMs: number; disallowPrefixes: string[] }>();
const lastHostRequestMs = new Map<string, number>();

export function isOfficialHostAllowed(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return false;
  return ALLOWED_OFFICIAL_HOSTS.some(
    (allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`),
  );
}

/**
 * Checks whether an IPv4 or IPv6 literal is private, loopback, link-local,
 * unspecified, carrier-grade NAT, documentation, or cloud metadata space.
 */
export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase();
  if (!ip) return true;
  if (isProhibitedScannerIp(ip)) return true;

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local
    if (ip.startsWith('fe80:') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // Link-local
    }
    if (ip.startsWith('ff')) return true; // Multicast
    if (ip.startsWith('::ffff:')) {
      const mappedV4 = ip.slice('::ffff:'.length);
      if (net.isIPv4(mappedV4)) return isPrivateOrReservedIp(mappedV4);
    }
    return false;
  }

  return true;
}

export async function validateOfficialUrlAndDns(
  rawUrl: string,
  options?: {
    lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
    allowHttpForTest?: boolean;
  },
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ResearchFetchError('INVALID_URL', 'URL is malformed.');
  }

  const allowedScheme = options?.allowHttpForTest
    ? parsed.protocol === 'https:' || parsed.protocol === 'http:'
    : parsed.protocol === 'https:';
  if (!allowedScheme) {
    throw new ResearchFetchError(
      'INVALID_URL',
      'Only https:// official source URLs are allowed for monitoring.',
    );
  }
  if (parsed.username || parsed.password) {
    throw new ResearchFetchError('INVALID_URL', 'Embedded credentials in URLs are prohibited.');
  }
  if (!isOfficialHostAllowed(parsed.hostname)) {
    throw new ResearchFetchError(
      'HOST_NOT_ALLOWED',
      `Host "${parsed.hostname}" is outside the official allowlist (rcub.ac.in, klebcagokak.com).`,
    );
  }

  // If hostname is already an IP literal, reject immediately
  if (net.isIP(parsed.hostname) !== 0) {
    throw new ResearchFetchError('PROHIBITED_IP', 'Direct IP addresses are prohibited.');
  }

  const lookupFn =
    options?.lookupFn ?? ((host: string) => dns.lookup(host, { all: true, verbatim: true }));
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookupFn(parsed.hostname);
  } catch (err) {
    throw new ResearchFetchError(
      'NETWORK_ERROR',
      `DNS lookup failed for "${parsed.hostname}": ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  }
  if (!addresses.length) {
    throw new ResearchFetchError('NETWORK_ERROR', `No DNS records found for "${parsed.hostname}".`);
  }
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new ResearchFetchError(
        'PROHIBITED_IP',
        `Resolved IP address for "${parsed.hostname}" is in a private or reserved range.`,
      );
    }
  }

  return parsed;
}

export function parseRobotsTxt(robotsBody: string): string[] {
  const disallowPrefixes: string[] = [];
  let inGlobalAgent = false;

  for (const rawLine of robotsBody.split(/\r?\n/)) {
    const commentStripped = rawLine.split('#')[0]?.trim() ?? '';
    if (!commentStripped) continue;
    const colonIdx = commentStripped.indexOf(':');
    if (colonIdx === -1) continue;
    const field = commentStripped.slice(0, colonIdx).trim().toLowerCase();
    const value = commentStripped.slice(colonIdx + 1).trim();

    if (field === 'user-agent') {
      inGlobalAgent = value === '*' || value.toLowerCase().includes('campusgenie');
    } else if (inGlobalAgent && field === 'disallow' && value) {
      disallowPrefixes.push(value);
    }
  }

  return disallowPrefixes;
}

export function isPathDisallowedByRobots(pathnameAndSearch: string, disallowPrefixes: string[]): boolean {
  return disallowPrefixes.some((prefix) => {
    if (prefix === '/') return true;
    return pathnameAndSearch.startsWith(prefix);
  });
}

async function waitForHostRateLimit(hostname: string): Promise<void> {
  const now = Date.now();
  const prev = lastHostRequestMs.get(hostname) ?? 0;
  const elapsed = now - prev;
  if (elapsed < MIN_HOST_DELAY_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_HOST_DELAY_MS - elapsed));
  }
  lastHostRequestMs.set(hostname, Date.now());
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new ResearchFetchError('BODY_TOO_LARGE', `Response exceeds ${maxBytes} bytes limit.`);
    }
    return text;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ResearchFetchError('BODY_TOO_LARGE', `Response exceeds ${maxBytes} bytes limit.`);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export function extractHtmlMetadataAndPdfs(
  html: string,
  baseUrl: string,
): { pageTitle: string | null; excerpt: string | null; discoveredPdfUrls: string[] } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch
    ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 200) || null
    : null;

  const cleanedText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();

  const excerpt = cleanedText ? cleanedText.slice(0, 600) : null;

  const pdfSet = new Set<string>();
  const hrefRegex = /href\s*=\s*["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    const rawHref = match[1]?.trim();
    if (!rawHref || !/\.pdf(\?.*)?$/i.test(rawHref)) continue;
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (
        (resolved.protocol === 'https:' || resolved.protocol === 'http:') &&
        isOfficialHostAllowed(resolved.hostname)
      ) {
        pdfSet.add(resolved.toString());
      }
    } catch {
      // Ignore malformed hrefs
    }
    if (pdfSet.size >= 40) break;
  }

  return {
    pageTitle,
    excerpt,
    discoveredPdfUrls: Array.from(pdfSet).sort(),
  };
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

async function fetchRobotsDisallow(origin: string, hostname: string): Promise<string[]> {
  const cached = robotsCache.get(hostname);
  if (cached && Date.now() - cached.fetchedAtMs < ROBOTS_CACHE_TTL_MS) {
    return cached.disallowPrefixes;
  }

  try {
    await waitForHostRateLimit(hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const res = await fetch(`${origin}/robots.txt`, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain' },
        signal: controller.signal,
      });
      if (res.ok) {
        const text = await readBoundedText(res, 64 * 1024);
        const prefixes = parseRobotsTxt(text);
        robotsCache.set(hostname, { fetchedAtMs: Date.now(), disallowPrefixes: prefixes });
        return prefixes;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Missing or unreadable robots.txt -> treat as no explicit disallows on allowlisted official site
  }

  robotsCache.set(hostname, { fetchedAtMs: Date.now(), disallowPrefixes: [] });
  return [];
}

/**
 * SSRF-safe HTTP fetcher restricted strictly to allowlisted official hosts
 * (rcub.ac.in, klebcagokak.com). Validates scheme, host allowlist, DNS IP resolution,
 * redirect hops, robots.txt, rate limits, timeouts, and response size.
 */
export async function safeFetchOfficialSource(req: SafeFetchRequest): Promise<SafeFetchResult> {
  let currentUrl = await validateOfficialUrlAndDns(req.url);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const disallowPrefixes = await fetchRobotsDisallow(currentUrl.origin, currentUrl.hostname);
    const pathAndSearch = `${currentUrl.pathname}${currentUrl.search}`;
    if (isPathDisallowedByRobots(pathAndSearch, disallowPrefixes)) {
      throw new ResearchFetchError(
        'ROBOTS_DISALLOWED',
        `Path "${pathAndSearch}" is disallowed by ${currentUrl.hostname}/robots.txt.`,
      );
    }

    await waitForHostRateLimit(currentUrl.hostname);

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1',
    };
    if (req.ifNoneMatch) headers['If-None-Match'] = req.ifNoneMatch;
    if (req.ifModifiedSince) headers['If-Modified-Since'] = req.ifModifiedSince;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
      const isDirectPdf = /\.pdf(\?.*)?$/i.test(currentUrl.pathname);
      response = await fetch(currentUrl.toString(), {
        method: isDirectPdf ? 'HEAD' : 'GET',
        redirect: 'manual',
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ResearchFetchError('TIMEOUT', `Request to ${currentUrl.toString()} timed out.`);
      }
      throw new ResearchFetchError(
        'NETWORK_ERROR',
        `Network error fetching ${currentUrl.toString()}: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }

    try {
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new ResearchFetchError('REDIRECT_BLOCKED', 'Redirect response missing Location header.');
        }
        if (hop >= MAX_REDIRECTS) {
          throw new ResearchFetchError('REDIRECT_BLOCKED', 'Too many redirects.');
        }
        const nextUrl = new URL(location, currentUrl.toString()).toString();
        currentUrl = await validateOfficialUrlAndDns(nextUrl);
        continue;
      }

      const etag = response.headers.get('etag');
      const lastModified = response.headers.get('last-modified');
      const contentType = response.headers.get('content-type');

      if (response.status === 304) {
        return {
          finalUrl: currentUrl.toString(),
          httpStatus: 304,
          notModified: true,
          etag: etag ?? req.ifNoneMatch ?? null,
          lastModified: lastModified ?? req.ifModifiedSince ?? null,
          contentType,
          contentHash: null,
          pageTitle: null,
          excerpt: null,
          discoveredPdfUrls: [],
          bodySkippedReason: '304 Not Modified',
        };
      }

      if (!response.ok) {
        throw new ResearchFetchError(
          'HTTP_ERROR',
          `Official source returned HTTP ${response.status}.`,
        );
      }

      const isPdfResponse =
        /application\/pdf/i.test(contentType ?? '') || /\.pdf(\?.*)?$/i.test(currentUrl.pathname);
      if (isPdfResponse) {
        // Avoid downloading full PDF bodies repeatedly; compare ETag/Last-Modified/Content-Length
        const contentLength = response.headers.get('content-length') ?? '';
        const metaHash = sha256Hex(`${etag ?? ''}|${lastModified ?? ''}|${contentLength}|${currentUrl.toString()}`);
        return {
          finalUrl: currentUrl.toString(),
          httpStatus: response.status,
          notModified: false,
          etag,
          lastModified,
          contentType,
          contentHash: metaHash,
          pageTitle: null,
          excerpt: null,
          discoveredPdfUrls: [currentUrl.toString()],
          bodySkippedReason: 'PDF header-only monitoring (manual upload + ClamAV scan required for ingestion)',
        };
      }

      const contentLengthHeader = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_HTML_BYTES) {
        throw new ResearchFetchError(
          'BODY_TOO_LARGE',
          `Response Content-Length (${contentLengthHeader}) exceeds ${MAX_HTML_BYTES} bytes.`,
        );
      }

      const html = await readBoundedText(response, MAX_HTML_BYTES);
      const { pageTitle, excerpt, discoveredPdfUrls } = extractHtmlMetadataAndPdfs(
        html,
        currentUrl.toString(),
      );
      const contentHash = sha256Hex(excerpt ?? html.slice(0, 200_000));

      return {
        finalUrl: currentUrl.toString(),
        httpStatus: response.status,
        notModified: false,
        etag,
        lastModified,
        contentType,
        contentHash,
        pageTitle,
        excerpt,
        discoveredPdfUrls,
        bodySkippedReason: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ResearchFetchError('REDIRECT_BLOCKED', 'Exceeded maximum redirect limit.');
}
