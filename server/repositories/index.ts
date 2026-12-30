import { env, StorageMode } from '../config/env';
import { ensureIndexes, IndexSummary } from '../db/indexes';
import {
  categorizeMongoError,
  connectDatabase,
  getSafeMongoErrorCode,
  isDatabaseConnected,
  SafeMongoErrorCategory,
} from '../db/mongoClient';
import { CampusGenieRepository } from './interfaces';
import { memoryRepository } from './memoryRepository';
import { mongoRepository } from './mongoRepository';

let activeMode: StorageMode = env.storageMode;
let activeRepository: CampusGenieRepository =
  activeMode === 'mongo' ? mongoRepository : memoryRepository;
let lastConnectionError: SafeMongoErrorCategory | null = null;
let lastErrorCode: number | null = null;
let lastFailedStep: 'connect' | 'indexes' | null = null;
let lastAuthHint: string | null = null;
let lastIndexSummaries: IndexSummary[] = [];
let initialStoragePromise: Promise<unknown> | null = null;
let initialStorageSettled = false;

export function getStorageMode(): StorageMode {
  return activeMode;
}

export function getRepository(): CampusGenieRepository {
  return activeRepository;
}

export function isStorageAvailable(): boolean {
  if (activeMode === 'memory') return true;
  return isDatabaseConnected();
}

export function getStorageStatus() {
  return {
    mode: activeMode,
    storage: activeRepository.storageKind,
    databaseConnected: activeMode === 'mongo' ? isDatabaseConnected() : false,
    errorCategory: activeMode === 'mongo' && (!isDatabaseConnected() || lastFailedStep === 'indexes')
      ? lastConnectionError
      : null,
    errorCode: lastErrorCode,
    failedStep: lastFailedStep,
    authHint: lastAuthHint,
    indexesEnsured: lastIndexSummaries.length > 0,
    indexCount: lastIndexSummaries.reduce((acc, s) => acc + s.indexes.length, 0),
  };
}

/**
 * Initializes the configured storage mode explicitly.
 * When STORAGE_MODE=mongo and Atlas is unavailable, this NEVER falls back to memory —
 * it marks databaseConnected=false so protected routes return HTTP 503 safely.
 */
export function initializeStorage(): Promise<{
  connected: boolean;
  errorCategory: SafeMongoErrorCategory | null;
  errorCode: number | null;
  failedStep: 'connect' | 'indexes' | null;
  authHint: string | null;
  indexes: IndexSummary[];
}> {
  initialStorageSettled = false;
  const run = performStorageInitialization().finally(() => {
    initialStorageSettled = true;
  });
  initialStoragePromise = run;
  return run;
}

export async function waitForInitialStorageReady(timeoutMs = 5000): Promise<void> {
  if (activeMode !== 'mongo' || isDatabaseConnected() || initialStorageSettled || !initialStoragePromise) {
    return;
  }
  await Promise.race([
    initialStoragePromise.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

async function performStorageInitialization(): Promise<{
  connected: boolean;
  errorCategory: SafeMongoErrorCategory | null;
  errorCode: number | null;
  failedStep: 'connect' | 'indexes' | null;
  authHint: string | null;
  indexes: IndexSummary[];
}> {
  if (activeMode === 'memory') {
    lastConnectionError = null;
    lastErrorCode = null;
    lastFailedStep = null;
    lastAuthHint = null;
    lastIndexSummaries = [];
    return {
      connected: false,
      errorCategory: null,
      errorCode: null,
      failedStep: null,
      authHint: null,
      indexes: [],
    };
  }

  let db;
  try {
    db = await connectDatabase();
  } catch (err) {
    const typed = err as {
      category?: SafeMongoErrorCategory;
      errorCode?: number | null;
      authHint?: string | null;
    };
    const category = typed.category ?? categorizeMongoError(err);
    const code = typed.errorCode ?? getSafeMongoErrorCode(err);
    const authHint = typed.authHint ?? null;
    lastConnectionError = category;
    lastErrorCode = code;
    lastFailedStep = 'connect';
    lastAuthHint = authHint;
    lastIndexSummaries = [];
    return {
      connected: false,
      errorCategory: category,
      errorCode: code,
      failedStep: 'connect',
      authHint,
      indexes: [],
    };
  }

  try {
    const indexes = await ensureIndexes(db);
    lastConnectionError = null;
    lastErrorCode = null;
    lastFailedStep = null;
    lastAuthHint = null;
    lastIndexSummaries = indexes;
    return {
      connected: true,
      errorCategory: null,
      errorCode: null,
      failedStep: null,
      authHint: null,
      indexes,
    };
  } catch (err) {
    const category = categorizeMongoError(err);
    const code = getSafeMongoErrorCode(err);
    lastConnectionError = category;
    lastErrorCode = code;
    lastFailedStep = 'indexes';
    lastAuthHint = null;
    lastIndexSummaries = [];
    return {
      connected: true,
      errorCategory: category,
      errorCode: code,
      failedStep: 'indexes',
      authHint: null,
      indexes: [],
    };
  }
}

/**
 * Controlled helper for automated tests only (switches mode without mutating process env globally).
 */
export function configureStorageForTest(mode: StorageMode, repositoryOverride?: CampusGenieRepository): void {
  activeMode = mode;
  activeRepository =
    repositoryOverride ?? (mode === 'mongo' ? mongoRepository : memoryRepository);
  lastConnectionError = mode === 'mongo' && !isDatabaseConnected() ? 'DATABASE_UNAVAILABLE' : null;
}

export async function shutdownStorage(): Promise<void> {
  await activeRepository.close();
}
