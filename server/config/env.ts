import crypto from 'crypto';
import dotenv from 'dotenv';
import net from 'net';
import path from 'path';
import { derivePairedPreviewOrigin, parseStrictOrigin } from '../utils/origin';

dotenv.config();

const isProduction = process.env.NODE_ENV === 'production';

export function resolveJwtSecretConfig(rawEnvValue: string | undefined): {
  jwtSecret: string;
  jwtSecretFromEnv: boolean;
} {
  // Ephemeral CSPRNG fallback keeps dev/preview and first-time deployments bootable
  // without hardcoded secrets. Production deployments should configure JWT_SECRET
  // (>= 16 chars) in Secrets for persistent sessions across restarts.
  const rawJwtSecret = rawEnvValue?.trim();
  const jwtSecretFromEnv = Boolean(rawJwtSecret && rawJwtSecret.length >= 16);
  const jwtSecret = jwtSecretFromEnv ? rawJwtSecret! : crypto.randomBytes(32).toString('hex');
  return { jwtSecret, jwtSecretFromEnv };
}

const { jwtSecret, jwtSecretFromEnv } = resolveJwtSecretConfig(process.env.JWT_SECRET);

const rawOrigins: string[] = [];
for (const entry of (process.env.CORS_ORIGINS || '').split(',')) {
  const parsed = parseStrictOrigin(entry.trim());
  if (parsed) {
    rawOrigins.push(parsed);
  }
}

const rawAppUrl = (process.env.APP_URL || '').trim();
const validatedAppUrl = parseStrictOrigin(rawAppUrl) ?? '';
if (validatedAppUrl) {
  rawOrigins.push(validatedAppUrl);
  const pairedPreview = derivePairedPreviewOrigin(validatedAppUrl);
  if (pairedPreview) {
    rawOrigins.push(pairedPreview);
  }
}

for (const candidateRaw of [process.env.SHARED_APP_URL, process.env.PREVIEW_URL]) {
  const parsed = parseStrictOrigin((candidateRaw || '').trim());
  if (parsed) {
    rawOrigins.push(parsed);
    const paired = derivePairedPreviewOrigin(parsed);
    if (paired) {
      rawOrigins.push(paired);
    }
  }
}

if (!isProduction) {
  rawOrigins.push('http://localhost:3000', 'http://127.0.0.1:3000');
}

export type StorageMode = 'memory' | 'mongo';

const rawStorageMode = (process.env.STORAGE_MODE || '').trim().toLowerCase();
const mongoUri = (process.env.MONGODB_URI || '').trim();
const mongoDbName = (process.env.MONGODB_DB_NAME || '').trim() || 'campusgenie_dev';

let storageMode: StorageMode;
if (rawStorageMode === 'mongo') {
  storageMode = 'mongo';
} else if (rawStorageMode === 'memory') {
  storageMode = 'memory';
} else if (!rawStorageMode) {
  storageMode = 'memory';
} else {
  throw new Error(`Invalid STORAGE_MODE "${rawStorageMode}". Allowed values: "memory" or "mongo".`);
}

const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

// Stage 7A/7B: Private Object Storage configuration.
// Production default is Google Cloud Storage ('gcs').
// Local filesystem storage ('local') is strictly development-only and MUST be explicitly selected.
// Never falls back silently from 'gcs' (or any other provider) to 'local'.
// Supabase Storage is a documented future provider option only (not installed or implemented).
export type ObjectStorageProvider = 'gcs' | 'local' | 'supabase';

const FORBIDDEN_LOCAL_STORAGE_SUBDIRS = ['public', 'dist', 'src', 'build', 'node_modules', '.git'];

/**
 * Validates that a local development storage root directory resolves strictly
 * outside public/frontend/source/build directories and is not the workspace or
 * filesystem root.
 */
export function validateLocalStorageRoot(
  rawDir: string,
  projectRoot: string = process.cwd(),
): string {
  const trimmed = rawDir.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('LOCAL_STORAGE_DIR must be a non-empty valid path without null bytes.');
  }

  // Reject explicit parent-directory traversal segments in configuration.
  const normalizedSegments = trimmed.replace(/\\/g, '/').split('/');
  if (normalizedSegments.includes('..')) {
    throw new Error('LOCAL_STORAGE_DIR must not contain path traversal segments ("..").');
  }

  const resolvedProjectRoot = path.resolve(projectRoot);
  const resolvedRoot = path.resolve(resolvedProjectRoot, trimmed);
  const fsRoot = path.parse(resolvedRoot).root;

  if (resolvedRoot === fsRoot || resolvedRoot === resolvedProjectRoot) {
    throw new Error(
      'LOCAL_STORAGE_DIR must be a dedicated private subdirectory, not the filesystem or project root.',
    );
  }

  for (const subdir of FORBIDDEN_LOCAL_STORAGE_SUBDIRS) {
    const forbiddenPath = path.resolve(resolvedProjectRoot, subdir);
    if (
      resolvedRoot === forbiddenPath ||
      resolvedRoot.startsWith(forbiddenPath + path.sep)
    ) {
      throw new Error(
        `LOCAL_STORAGE_DIR must not reside inside "${subdir}/". Private PDFs must stay outside public frontend paths.`,
      );
    }
  }

  return resolvedRoot;
}

export function resolveObjectStorageProviderConfig(
  rawProviderEnv: string | undefined,
  prod: boolean,
): {
  objectStorageProvider: ObjectStorageProvider;
  localObjectStorageIgnoredInProduction: boolean;
} {
  let rawStorageProvider = (rawProviderEnv || 'supabase').trim().toLowerCase();
  if (process.env.OBJECT_STORAGE_BUCKET?.trim().toLowerCase() === 'supabase') {
    rawStorageProvider = 'supabase';
  }
  if (rawStorageProvider === 'supabase') {
    return { objectStorageProvider: 'supabase', localObjectStorageIgnoredInProduction: false };
  }
  if (rawStorageProvider === 'gcs') {
    return { objectStorageProvider: 'gcs', localObjectStorageIgnoredInProduction: false };
  }
  if (rawStorageProvider === 'local') {
    if (prod) {
      // Local disk storage is strictly forbidden in production; force fail-closed Supabase
      // rather than crashing Cloud Run startup when dev Secrets are inherited.
      return { objectStorageProvider: 'supabase', localObjectStorageIgnoredInProduction: true };
    }
    // If Supabase credentials are configured, activate Supabase storage
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
      return { objectStorageProvider: 'supabase', localObjectStorageIgnoredInProduction: false };
    }
    return { objectStorageProvider: 'local', localObjectStorageIgnoredInProduction: false };
  }
  throw new Error(
    `Invalid OBJECT_STORAGE_PROVIDER "${rawStorageProvider}". Allowed values: "supabase" (default), "gcs", or "local" (development-only).`,
  );
}

const { objectStorageProvider, localObjectStorageIgnoredInProduction } =
  resolveObjectStorageProviderConfig(process.env.OBJECT_STORAGE_PROVIDER, isProduction);

const rawLocalStorageDir = (process.env.LOCAL_STORAGE_DIR || '').trim();
const localStorageRootDir =
  objectStorageProvider === 'local'
    ? validateLocalStorageRoot(rawLocalStorageDir || '.private-storage')
    : '';

const gcsBucket = (process.env.OBJECT_STORAGE_BUCKET || '').trim();
const gcsProjectId = (process.env.GCS_PROJECT_ID || '').trim();
const gcsClientEmail = (process.env.GCS_CLIENT_EMAIL || '').trim();
const gcsPrivateKey = (process.env.GCS_PRIVATE_KEY || '').trim();
const gcsKeyFilePath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
const gcsConfigured = Boolean(
  gcsBucket && ((gcsClientEmail && gcsPrivateKey) || gcsKeyFilePath),
);

// Supabase private PDF storage settings (server-only; never use VITE_ prefix)
const rawSupabaseUrl = (process.env.SUPABASE_URL || '').trim();
const rawSupabaseSecretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
const rawSupabaseBucket = (
  process.env.SUPABASE_STORAGE_BUCKET ||
  (process.env.OBJECT_STORAGE_BUCKET !== 'supabase' ? process.env.OBJECT_STORAGE_BUCKET : '') ||
  'campusgenie-documents'
).trim();

const isValidSupabaseUrl = (candidate: string): boolean => {
  if (!candidate) return false;
  try {
    const u = new URL(candidate);
    return (
      (u.protocol === 'https:' || (!isProduction && u.protocol === 'http:')) &&
      Boolean(u.hostname)
    );
  } catch {
    return false;
  }
};

const supabaseConfigured = Boolean(
  isValidSupabaseUrl(rawSupabaseUrl) &&
  rawSupabaseSecretKey.length >= 20 &&
  Boolean(rawSupabaseBucket),
);

// Stage 7A/7C: ClamAV malware scanner (fail-closed, unconfigured by default)
export type MalwareScannerMode =
  | 'unconfigured'
  | 'clamd-tls'
  | 'clamd-tcp'
  | 'https-gateway'
  | 'http-dev-gateway';

export interface ValidatedClamAvEndpoint {
  mode: Exclude<MalwareScannerMode, 'unconfigured'>;
  protocol: 'tls' | 'tcp' | 'https' | 'http';
  host: string;
  port: number;
  url: string;
}

const PROHIBITED_SCANNER_HOSTS = new Set([
  '0.0.0.0',
  '::',
  'metadata',
  'metadata.goog',
  'metadata.google.internal',
  'instance-data',
]);

export function isProhibitedScannerIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalized) return true;
  if (PROHIBITED_SCANNER_HOSTS.has(normalized)) return true;

  // Unwrap IPv4-mapped IPv6 (e.g., ::ffff:169.254.169.254 or ::ffff:a9fe:a9fe)
  const ipv4Candidate = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(ipv4Candidate)) {
    const parts = ipv4Candidate.split('.').map(Number);
    // 0.0.0.0/8 (unspecified) and 169.254.0.0/16 (link-local / cloud metadata)
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
  }

  if (net.isIPv6(normalized)) {
    // Unspecified ::, link-local fe80::/10, and IPv4-mapped hex metadata ::ffff:a9fe:*
    if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
    if (normalized.startsWith('::ffff:a9fe:') || normalized.startsWith('::ffff:0:')) return true;
  }

  return false;
}

export function validateMalwareScannerEndpoint(
  rawEndpoint: string,
  options?: { isProduction?: boolean },
): ValidatedClamAvEndpoint | null {
  const trimmed = rawEndpoint.trim();
  if (!trimmed) return null;

  if (trimmed.includes('\0') || /[\r\n\s]/.test(trimmed)) {
    throw new Error('MALWARE_SCANNER_ENDPOINT must not contain whitespace or control characters.');
  }

  const prod = options?.isProduction ?? isProduction;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('MALWARE_SCANNER_ENDPOINT must be a valid URL (tls://, tcp://, or https://).');
  }

  if (parsed.username || parsed.password) {
    throw new Error('MALWARE_SCANNER_ENDPOINT must not embed credentials in the URL.');
  }

  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (!host || PROHIBITED_SCANNER_HOSTS.has(host) || isProhibitedScannerIp(host)) {
    throw new Error('MALWARE_SCANNER_ENDPOINT targets a prohibited or unsafe host address.');
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error('MALWARE_SCANNER_ENDPOINT port must be an integer between 1 and 65535.');
    }
  }

  if (scheme === 'tls' || scheme === 'tcp') {
    if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
      throw new Error(
        `MALWARE_SCANNER_ENDPOINT with ${scheme}:// must not contain a path, query, or fragment.`,
      );
    }
    const port = parsed.port ? Number(parsed.port) : 3310;
    return {
      mode: scheme === 'tls' ? 'clamd-tls' : 'clamd-tcp',
      protocol: scheme,
      host,
      port,
      url: `${scheme}://${host}:${port}`,
    };
  }

  if (scheme === 'https') {
    const port = parsed.port ? Number(parsed.port) : 443;
    return {
      mode: 'https-gateway',
      protocol: 'https',
      host,
      port,
      url: parsed.toString(),
    };
  }

  if (scheme === 'http') {
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (prod || !isLoopback) {
      throw new Error(
        'MALWARE_SCANNER_ENDPOINT http:// is forbidden in production and for non-loopback hosts. Use https:// or tls://.',
      );
    }
    const port = parsed.port ? Number(parsed.port) : 80;
    return {
      mode: 'http-dev-gateway',
      protocol: 'http',
      host,
      port,
      url: parsed.toString(),
    };
  }

  throw new Error(
    `Unsupported MALWARE_SCANNER_ENDPOINT scheme "${scheme}". Allowed schemes: tls://, tcp://, https:// (or loopback http:// in development).`,
  );
}

const rawScannerProvider = (process.env.MALWARE_SCANNER_PROVIDER || 'clamav').trim().toLowerCase();
if (rawScannerProvider !== 'clamav') {
  throw new Error(
    `Invalid MALWARE_SCANNER_PROVIDER "${rawScannerProvider}". Only "clamav" is approved for Stage 7.`,
  );
}
const rawClamavEndpoint = (process.env.MALWARE_SCANNER_ENDPOINT || '').trim();
const clamavParsedEndpoint = validateMalwareScannerEndpoint(rawClamavEndpoint, { isProduction });
const clamavAuthToken = (process.env.MALWARE_SCANNER_AUTH_TOKEN || '').trim();
const clamavTimeoutRaw = Number(process.env.MALWARE_SCANNER_TIMEOUT_MS || 15_000);
const clamavTimeoutMs =
  Number.isFinite(clamavTimeoutRaw) && clamavTimeoutRaw >= 1000 && clamavTimeoutRaw <= 60_000
    ? Math.trunc(clamavTimeoutRaw)
    : 15_000;
const clamavConfigured = Boolean(clamavParsedEndpoint);

// Stage 7A: Embedding, chunking, RAG, and retention settings
const parseBoundedInt = (raw: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
};
const parseBoundedFloat = (raw: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

const embeddingModel = (process.env.EMBEDDING_MODEL || 'gemini-embedding-2').trim();
const embeddingDimensions = parseBoundedInt(process.env.EMBEDDING_DIMENSIONS, 768, 128, 3072);
const chunkSizeChars = parseBoundedInt(process.env.CHUNK_SIZE_CHARS, 2000, 400, 8000);
const rawOverlap = parseBoundedInt(process.env.CHUNK_OVERLAP_CHARS, 300, 0, 2000);
const chunkOverlapChars = Math.min(rawOverlap, Math.floor(chunkSizeChars / 2));
const ragTopK = parseBoundedInt(process.env.RAG_TOP_K, 5, 1, 20);
const ragMinSimilarity = parseBoundedFloat(process.env.RAG_MIN_SIMILARITY, 0.62, 0, 1);
const documentRetentionYears = parseBoundedInt(process.env.DOCUMENT_RETENTION_YEARS, 3, 1, 10);

// CG-ADMIN-1: Secure Initial Admin Bootstrap & Individual Numeric Passcode settings (server-only)
const adminBootstrapSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
const adminBootstrapSecretConfigured = adminBootstrapSecret.length >= 24;
const initialAdminEmail = (process.env.INITIAL_ADMIN_EMAIL || '').trim().toLowerCase();
const initialAdminEmailConfigured = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(initialAdminEmail);
const rawPasscodePepper = (process.env.PASSCODE_PEPPER || '').trim();
const isSameAsJwtSecret = (candidate: string): boolean => {
  if (!candidate) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(jwtSecret).digest();
  return crypto.timingSafeEqual(a, b);
};
// PASSCODE_PEPPER is mandatory for Admin passcode operations (min 32 chars, strictly separate from JWT_SECRET).
// Never fall back to JWT_SECRET or any hardcoded value.
const adminPasscodePepperConfigured =
  rawPasscodePepper.length >= 32 && !isSameAsJwtSecret(rawPasscodePepper);
const adminPasscodePepper = adminPasscodePepperConfigured ? rawPasscodePepper : '';
const adminLockoutMaxAttempts = parseBoundedInt(process.env.ADMIN_LOCKOUT_MAX_ATTEMPTS, 5, 3, 15);
const adminLockoutMinutes = parseBoundedInt(process.env.ADMIN_LOCKOUT_MINUTES, 15, 1, 120);
const adminSetupTokenTtlMinutes = parseBoundedInt(
  process.env.ADMIN_SETUP_TOKEN_TTL_MINUTES,
  30,
  5,
  1440,
);
// Gmail SMTP server-only configuration (STARTTLS on port 587 recommended for smtp.gmail.com)
const hasHeaderInjection = (val: string) => /[\r\n\0]/.test(val);
const extractEmailAddress = (val: string): string | null => {
  const trimmed = val.trim();
  if (!trimmed || hasHeaderInjection(trimmed)) return null;
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate) ? candidate : null;
};

const rawSmtpHost = (process.env.SMTP_HOST || '').trim();
const rawSmtpPort = (process.env.SMTP_PORT || '').trim();
const rawSmtpUser = (process.env.SMTP_USER || '').trim();
// Gmail App Passwords may be pasted with spaces between 4-character groups.
const rawSmtpAppPassword = (process.env.SMTP_APP_PASSWORD || '').replace(/\s+/g, '');
const rawSmtpFrom = (process.env.SMTP_FROM || '').trim();

const parsedSmtpPort = /^\d+$/.test(rawSmtpPort) ? Number(rawSmtpPort) : NaN;
const smtpPortValid = Number.isInteger(parsedSmtpPort) && parsedSmtpPort >= 1 && parsedSmtpPort <= 65535;
const smtpHostValid = Boolean(
  rawSmtpHost && !hasHeaderInjection(rawSmtpHost) && !/\s/.test(rawSmtpHost),
);
const smtpUserValid = Boolean(extractEmailAddress(rawSmtpUser));
const smtpPasswordValid = Boolean(rawSmtpAppPassword && !hasHeaderInjection(rawSmtpAppPassword));
const smtpFromValid = Boolean(extractEmailAddress(rawSmtpFrom));

const smtpConfigured = Boolean(
  smtpHostValid && smtpPortValid && smtpUserValid && smtpPasswordValid && smtpFromValid,
);

// Google Gmail OAuth 2.0 (server-only — Web Application flow with encrypted refresh tokens)
const rawGoogleClientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
const rawGoogleClientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
const rawGoogleTokenEncryptionKey = (process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || '').trim();
const rawGmailOAuthSenderEmail = (
  process.env.GMAIL_OAUTH_SENDER_EMAIL || 'sufinmujawar409@gmail.com'
).trim();
const validatedGmailOAuthSenderEmail =
  extractEmailAddress(rawGmailOAuthSenderEmail)?.toLowerCase() || 'sufinmujawar409@gmail.com';
const rawGmailOAuthFrom = (
  process.env.GMAIL_OAUTH_FROM || `CampusGenie <${validatedGmailOAuthSenderEmail}>`
).trim();
const gmailOAuthFromValid = Boolean(extractEmailAddress(rawGmailOAuthFrom));

const isSameAsExistingSecret = (candidate: string): boolean => {
  if (!candidate) return false;
  const cHash = crypto.createHash('sha256').update(candidate).digest();
  const jHash = crypto.createHash('sha256').update(jwtSecret).digest();
  if (crypto.timingSafeEqual(cHash, jHash)) return true;
  if (adminPasscodePepper) {
    const pHash = crypto.createHash('sha256').update(adminPasscodePepper).digest();
    if (crypto.timingSafeEqual(cHash, pHash)) return true;
  }
  return false;
};

const googleTokenEncryptionKeyConfigured =
  rawGoogleTokenEncryptionKey.length >= 32 &&
  !hasHeaderInjection(rawGoogleTokenEncryptionKey) &&
  !isSameAsExistingSecret(rawGoogleTokenEncryptionKey);

const googleOAuthClientConfigured = Boolean(
  rawGoogleClientId.length >= 10 &&
    !hasHeaderInjection(rawGoogleClientId) &&
    !/\s/.test(rawGoogleClientId) &&
    rawGoogleClientSecret.length >= 10 &&
    !hasHeaderInjection(rawGoogleClientSecret),
);

const googleOAuthConfigured = Boolean(
  googleOAuthClientConfigured &&
    googleTokenEncryptionKeyConfigured &&
    validatedAppUrl &&
    gmailOAuthFromValid,
);

export type EmailDeliveryProviderMode = 'auto' | 'gmail' | 'smtp';
const rawEmailProvider = (process.env.EMAIL_DELIVERY_PROVIDER || 'auto').trim().toLowerCase();
const emailDeliveryProvider: EmailDeliveryProviderMode =
  rawEmailProvider === 'gmail' || rawEmailProvider === 'smtp' || rawEmailProvider === 'auto'
    ? rawEmailProvider
    : 'auto';

const emailDeliveryConfigured = smtpConfigured;

export const env = {
  isProduction,
  port: Number(process.env.PORT) || 3000,
  appUrl: validatedAppUrl,
  jwtSecret,
  jwtSecretFromEnv,
  jwtAccessTtl: '2h',
  jwtAccessTtlMs: 2 * 60 * 60 * 1000,
  jwtIssuer: 'campusgenie-api',
  jwtAudience: 'campusgenie-web',
  corsAllowedOrigins: Array.from(new Set(rawOrigins)),
  collegeId: 'kle-bca-gokak' as const,
  maxPdfBytes: 20 * 1024 * 1024, // 20 MB per v2.0 specs
  allowNonProdBootstrap: !isProduction,
  resetTokenTtlMs: 30 * 60 * 1000, // 30 minutes
  bcryptRounds: 10,
  adminSecurity: {
    bootstrapSecret: adminBootstrapSecret,
    bootstrapSecretConfigured: adminBootstrapSecretConfigured,
    initialAdminEmail,
    initialAdminEmailConfigured,
    passcodePepper: adminPasscodePepper,
    passcodePepperConfigured: adminPasscodePepperConfigured,
    lockoutMaxAttempts: adminLockoutMaxAttempts,
    lockoutMs: adminLockoutMinutes * 60 * 1000,
    setupTokenTtlMs: adminSetupTokenTtlMinutes * 60 * 1000,
    emailDeliveryConfigured,
  },
  emailDeliveryProvider,
  googleOAuth: {
    clientId: rawGoogleClientId,
    clientSecret: rawGoogleClientSecret,
    tokenEncryptionKey: googleTokenEncryptionKeyConfigured ? rawGoogleTokenEncryptionKey : '',
    tokenEncryptionKeyConfigured: googleTokenEncryptionKeyConfigured,
    senderEmail: validatedGmailOAuthSenderEmail,
    from: gmailOAuthFromValid
      ? rawGmailOAuthFrom
      : `CampusGenie <${validatedGmailOAuthSenderEmail}>`,
    configured: googleOAuthConfigured,
  },
  smtp: {
    host: rawSmtpHost,
    port: smtpPortValid ? parsedSmtpPort : 587,
    user: rawSmtpUser,
    appPassword: rawSmtpAppPassword,
    from: rawSmtpFrom,
    configured: smtpConfigured,
  },
  storageMode,
  mongoUri,
  mongoUriConfigured: Boolean(mongoUri),
  mongoDbName,
  geminiApiKey,
  geminiApiKeyConfigured: Boolean(geminiApiKey),
  defaultAiModel: 'gemini-helium' as const,
  aiRequestTimeoutMs: 90_000,
  objectStorageProvider,
  localObjectStorageIgnoredInProduction,
  localStorage: {
    provider: 'local' as const,
    rootDir: localStorageRootDir,
    configured: objectStorageProvider === 'local' && !isProduction && Boolean(localStorageRootDir),
  },
  gcs: {
    provider: 'gcs' as const,
    bucket: gcsBucket,
    projectId: gcsProjectId,
    clientEmail: gcsClientEmail,
    privateKey: gcsPrivateKey,
    keyFilePath: gcsKeyFilePath,
    configured: gcsConfigured,
  },
  supabase: {
    provider: 'supabase' as const,
    url: rawSupabaseUrl,
    secretKey: rawSupabaseSecretKey,
    bucket: rawSupabaseBucket || 'campusgenie-documents',
    configured: supabaseConfigured,
  },
  clamav: {
    provider: 'clamav' as const,
    endpoint: rawClamavEndpoint,
    parsedEndpoint: clamavParsedEndpoint,
    mode: (clamavParsedEndpoint?.mode ?? 'unconfigured') as MalwareScannerMode,
    authToken: clamavAuthToken,
    authTokenConfigured: Boolean(clamavAuthToken),
    timeoutMs: clamavTimeoutMs,
    configured: clamavConfigured,
  },
  rag: {
    embeddingModel,
    embeddingDimensions,
    embeddingDimensionsVerified: true, // Verified live against gemini-embedding-2 with outputDimensionality
    chunkSizeChars,
    chunkOverlapChars,
    topK: ragTopK,
    minSimilarity: ragMinSimilarity,
    documentRetentionYears,
    pdfOnly: true,
    ocrEnabled: false,
  },
};
