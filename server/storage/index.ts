import { env, ObjectStorageProvider } from '../config/env';
import { ObjectStorageAdapter } from '../rag/contracts';
import { GcsObjectStorageAdapter } from './gcsObjectStorage';
import { LocalDevObjectStorageAdapter } from './localDevObjectStorage';
import { SupabaseObjectStorageAdapter } from './supabaseObjectStorage';

export interface ObjectStorageStatus {
  provider: ObjectStorageProvider;
  configured: boolean;
  isDevelopmentOnly: boolean;
}

let cachedAdapter: ObjectStorageAdapter | null = null;

/**
 * Explicit object-storage provider factory.
 * - OBJECT_STORAGE_PROVIDER=supabase (default): returns SupabaseObjectStorageAdapter.
 *   Never falls back silently to local storage if Supabase is unconfigured or unavailable.
 * - OBJECT_STORAGE_PROVIDER=gcs: returns GcsObjectStorageAdapter.
 * - OBJECT_STORAGE_PROVIDER=local (development-only): returns LocalDevObjectStorageAdapter.
 *   Forbidden in production (enforced by env.ts and adapter constructor).
 */
export function getObjectStorage(): ObjectStorageAdapter {
  if (cachedAdapter) return cachedAdapter;

  if (env.objectStorageProvider === 'local') {
    if (env.isProduction) {
      throw new Error(
        'OBJECT_STORAGE_PROVIDER="local" is strictly forbidden in production environments.',
      );
    }
    cachedAdapter = new LocalDevObjectStorageAdapter();
    return cachedAdapter;
  }

  if (env.objectStorageProvider === 'gcs') {
    cachedAdapter = new GcsObjectStorageAdapter();
    return cachedAdapter;
  }

  cachedAdapter = new SupabaseObjectStorageAdapter();
  return cachedAdapter;
}

/**
 * Test-only injection helper to set or reset the active object storage adapter.
 */
export function configureObjectStorageForTest(adapterOverride: ObjectStorageAdapter | null): void {
  cachedAdapter = adapterOverride;
}

/**
 * Safe non-secret status summary for health checks.
 * Never exposes filesystem paths, bucket names, or credentials.
 */
export function getObjectStorageStatus(): ObjectStorageStatus {
  const adapter = getObjectStorage();
  return {
    provider: adapter.provider,
    configured: adapter.isConfigured(),
    isDevelopmentOnly: adapter.provider === 'local',
  };
}
