import { Db, MongoClient } from 'mongodb';
import { env } from '../config/env';

let client: MongoClient | null = null;
let database: Db | null = null;
let connected = false;

export type SafeMongoErrorCategory =
  | 'MISSING_URI'
  | 'INVALID_URI'
  | 'AUTH_FAILED'
  | 'PERMISSION_DENIED'
  | 'NETWORK_OR_TIMEOUT'
  | 'DUPLICATE_KEY'
  | 'DATABASE_UNAVAILABLE';

/**
 * Categorizes MongoDB errors safely without ever exposing connection strings,
 * credentials, hostnames, or raw internal stack traces.
 */
export function categorizeMongoError(err: unknown): SafeMongoErrorCategory {
  if (!err || typeof err !== 'object') return 'DATABASE_UNAVAILABLE';
  const e = err as { code?: number; name?: string; message?: string };
  const text = `${e.name || ''} ${e.message || ''}`;
  if (e.code === 11000) return 'DUPLICATE_KEY';
  if (e.code === 13 || /not authorized|unauthorized/i.test(text)) return 'PERMISSION_DENIED';
  if (e.code === 18 || e.code === 8000 || /authentication failed|bad auth/i.test(text)) {
    return 'AUTH_FAILED';
  }
  if (/Invalid scheme|MongoParseError|URI malformed/i.test(text)) return 'INVALID_URI';
  if (/ServerSelection|Timeout|ECONNREFUSED|ENOTFOUND|network/i.test(text)) {
    return 'NETWORK_OR_TIMEOUT';
  }
  return 'DATABASE_UNAVAILABLE';
}

export function getSafeMongoErrorCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'number' ? code : null;
}

export function getSafeAuthHint(uri: string): string | null {
  try {
    const hasTrailingQuote = uri.endsWith('"') || uri.endsWith("'");
    if (hasTrailingQuote) return 'trailing_quote_detected';
    const hasBrackets = uri.includes('<') || uri.includes('>');
    if (hasBrackets) return 'angle_brackets_detected';
    const parsed = new URL(uri);
    const authSource = parsed.searchParams.get('authSource');
    if (authSource && authSource !== 'admin') return 'non_admin_auth_source';
    if (!parsed.username || !parsed.password) return 'missing_credentials';
    if (/\s/.test(uri)) return 'whitespace_detected';
    if (parsed.password.includes('+') || parsed.password.includes(' ')) {
      return 'unencoded_special_char';
    }
    return 'verify_atlas_user_and_password_match';
  } catch {
    return 'unparseable_uri';
  }
}

export function isDuplicateKeyError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: number }).code === 11000);
}

export async function connectDatabase(): Promise<Db> {
  if (database && client && connected) {
    return database;
  }

  if (!env.mongoUri) {
    connected = false;
    const err = new Error('MONGODB_URI is not configured.');
    (err as { category?: SafeMongoErrorCategory }).category = 'MISSING_URI';
    throw err;
  }

  if (!/^mongodb(\+srv)?:\/\//.test(env.mongoUri)) {
    connected = false;
    const err = new Error('MONGODB_URI scheme is invalid.');
    (err as { category?: SafeMongoErrorCategory }).category = 'INVALID_URI';
    throw err;
  }

  const nextClient = new MongoClient(env.mongoUri, {
    maxPoolSize: 10,
    minPoolSize: 1,
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 15000,
  });

  try {
    await nextClient.connect();
    const db = nextClient.db(env.mongoDbName);
    await db.command({ ping: 1 });
    // Enforce one student account per college roll number at the database level.
    // This unique partial index closes the race where two signups pass an application-level pre-check together.
    await db.collection('users').createIndex(
      { collegeId: 1, collegeStudentId: 1 },
      {
        name: 'uniq_student_college_id',
        unique: true,
        partialFilterExpression: {
          collegeId: 'kle-bca-gokak',
          role: 'STUDENT',
          collegeStudentId: { $type: 'string' },
        },
      },
    );
    client = nextClient;
    database = db;
    connected = true;
    return db;
  } catch (err) {
    connected = false;
    await nextClient.close().catch(() => {});
    const category = categorizeMongoError(err);
    const code = getSafeMongoErrorCode(err);
    const authHint = category === 'AUTH_FAILED' ? getSafeAuthHint(env.mongoUri) : null;
    const wrapped = new Error(`MongoDB connection failed (${category}).`) as Error & {
      category?: SafeMongoErrorCategory;
      errorCode?: number | null;
      authHint?: string | null;
    };
    wrapped.category = category;
    wrapped.errorCode = code;
    wrapped.authHint = authHint;
    throw wrapped;
  }
}

export function getDatabase(): Db {
  if (!database || !connected) {
    throw new Error('MongoDB database is not connected.');
  }
  return database;
}

export function isDatabaseConnected(): boolean {
  return connected && Boolean(database);
}

export async function pingDatabase(): Promise<boolean> {
  if (!database || !client) {
    connected = false;
    return false;
  }
  try {
    await database.command({ ping: 1 });
    connected = true;
    return true;
  } catch {
    connected = false;
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  const active = client;
  client = null;
  database = null;
  connected = false;
  if (active) {
    await active.close().catch(() => {});
  }
}
