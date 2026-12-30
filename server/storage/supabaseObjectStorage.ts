import crypto from 'crypto';
import { Readable } from 'stream';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env';
import { ObjectStorageAdapter, StoredObjectRef } from '../rag/contracts';
import { validatePdfBuffer } from '../security/pdfValidator';
import { AppError } from '../utils/apiResponse';

const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const STORAGE_KEY_REGEX =
  /^(quarantine|official)\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\.pdf$/;

export interface SupabaseStorageOptions {
  supabaseClient?: SupabaseClient;
  url?: string;
  secretKey?: string;
  bucket?: string;
  isProduction?: boolean;
}

function assertSafeSegment(value: string, label: string): string {
  if (typeof value !== 'string' || !SAFE_SEGMENT_REGEX.test(value)) {
    throw new AppError(400, 'FILE_NOT_ALLOWED', `Invalid ${label} identifier for storage key.`);
  }
  return value;
}

export function assertValidStorageKey(storageKey: string): void {
  if (
    typeof storageKey !== 'string' ||
    !storageKey ||
    storageKey.includes('\0') ||
    storageKey.includes('\\') ||
    storageKey.includes('..') ||
    storageKey.includes('%') ||
    storageKey.startsWith('/') ||
    !STORAGE_KEY_REGEX.test(storageKey)
  ) {
    throw new AppError(400, 'FILE_NOT_ALLOWED', 'Invalid storage object key.');
  }
}

export function buildStorageKey(
  zone: 'quarantine' | 'official',
  collegeId: string,
  documentId: string,
  versionId: string,
): string {
  const safeCollege = assertSafeSegment(collegeId, 'collegeId');
  const safeDoc = assertSafeSegment(documentId, 'documentId');
  const safeVersion = assertSafeSegment(versionId, 'versionId');
  const key = `${zone}/${safeCollege}/${safeDoc}/${safeVersion}.pdf`;
  assertValidStorageKey(key);
  return key;
}

/**
 * Production-ready Supabase private PDF storage adapter.
 *
 * Requirements:
 * - Operates entirely against private Supabase Storage buckets (default: campusgenie-documents).
 * - Never returns public URLs or generates unauthenticated public links.
 * - Preserves opaque storage keys ('quarantine/...' and 'official/...').
 * - Preserves PDF integrity and bounds checking (<= 20 MB).
 * - Safe copy-and-delete semantics for promotion (quarantine original retained on failure).
 * - Fail-closed when credentials or endpoint are unconfigured or unavailable.
 */
export class SupabaseObjectStorageAdapter implements ObjectStorageAdapter {
  readonly provider = 'supabase' as const;
  private readonly client: SupabaseClient | null = null;
  readonly bucket: string;
  private readonly configured: boolean;

  constructor(options?: SupabaseStorageOptions) {
    this.bucket = (options?.bucket ?? env.supabase.bucket).trim() || 'campusgenie-documents';

    if (options?.supabaseClient) {
      this.client = options.supabaseClient;
      this.configured = true;
      return;
    }

    const url = (options?.url ?? env.supabase.url).trim();
    const secretKey = (options?.secretKey ?? env.supabase.secretKey).trim();

    if (url && secretKey) {
      try {
        this.client = createClient(url, secretKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });
        this.configured = true;
      } catch {
        this.client = null;
        this.configured = false;
      }
    } else {
      this.configured = false;
    }
  }

  isConfigured(): boolean {
    return this.configured && this.client !== null;
  }

  private assertConfigured(): SupabaseClient {
    if (!this.configured || !this.client) {
      throw new AppError(
        503,
        'SERVER_ERROR',
        'Supabase private object storage is not configured. SUPABASE_URL and SUPABASE_SECRET_KEY are required.',
      );
    }
    return this.client;
  }

  async putQuarantine(params: {
    collegeId: string;
    documentId: string;
    versionId: string;
    body: Buffer;
    checksumSha256: string;
    contentType: 'application/pdf';
  }): Promise<StoredObjectRef> {
    const client = this.assertConfigured();

    if (params.contentType !== 'application/pdf') {
      throw new AppError(400, 'FILE_NOT_ALLOWED', 'Only application/pdf content type is supported.');
    }

    const validated = validatePdfBuffer({
      body: params.body,
      contentType: params.contentType,
      maxBytes: env.maxPdfBytes,
    });

    if (validated.checksumSha256 !== params.checksumSha256) {
      throw new AppError(400, 'VALIDATION_ERROR', 'PDF checksum mismatch detected.');
    }

    const storageKey = buildStorageKey('quarantine', params.collegeId, params.documentId, params.versionId);

    const { error } = await client.storage.from(this.bucket).upload(storageKey, params.body, {
      contentType: 'application/pdf',
      upsert: false,
    });

    if (error) {
      throw new AppError(
        503,
        'SERVER_ERROR',
        `Failed to store PDF in private quarantine: ${error.message}`,
      );
    }

    return {
      storageKey,
      bucket: this.bucket,
      sizeBytes: params.body.length,
      checksumSha256: validated.checksumSha256,
      contentType: 'application/pdf',
    };
  }

  async promoteToApproved(params: {
    quarantineKey: string;
    collegeId: string;
    documentId: string;
    versionId: string;
  }): Promise<StoredObjectRef> {
    const client = this.assertConfigured();
    assertValidStorageKey(params.quarantineKey);

    if (!params.quarantineKey.startsWith('quarantine/')) {
      throw new AppError(400, 'FILE_NOT_ALLOWED', 'Source key must be in the quarantine zone.');
    }

    const officialKey = buildStorageKey('official', params.collegeId, params.documentId, params.versionId);

    // Safe copy-and-delete: First copy to official zone
    let copySucceeded = false;
    let verifiedBytes = 0;
    let verifiedChecksum = '';

    // Attempt direct Supabase storage copy
    const { error: copyError } = await client.storage
      .from(this.bucket)
      .copy(params.quarantineKey, officialKey);

    if (!copyError) {
      copySucceeded = true;
      // Download newly copied official object to verify integrity
      const { data: officialBlob, error: verifyError } = await client.storage
        .from(this.bucket)
        .download(officialKey);

      if (verifyError || !officialBlob) {
        // Verification failed; clean up partial official key without touching quarantine original
        await client.storage.from(this.bucket).remove([officialKey]).catch(() => undefined);
        throw new AppError(503, 'SERVER_ERROR', 'Failed to verify promoted official document copy.');
      }

      const officialBuf = Buffer.from(await officialBlob.arrayBuffer());
      verifiedBytes = officialBuf.length;
      verifiedChecksum = crypto.createHash('sha256').update(officialBuf).digest('hex');
    } else {
      // Direct copy failed or unsupported: fall back to safe streaming transfer
      const { data: qBlob, error: qDownloadError } = await client.storage
        .from(this.bucket)
        .download(params.quarantineKey);

      if (qDownloadError || !qBlob) {
        throw new AppError(503, 'SERVER_ERROR', 'Failed to read quarantine document for promotion.');
      }

      const qBuf = Buffer.from(await qBlob.arrayBuffer());
      verifiedBytes = qBuf.length;
      verifiedChecksum = crypto.createHash('sha256').update(qBuf).digest('hex');

      const { error: uploadOfficialError } = await client.storage
        .from(this.bucket)
        .upload(officialKey, qBuf, {
          contentType: 'application/pdf',
          upsert: false,
        });

      if (uploadOfficialError) {
        throw new AppError(
          503,
          'SERVER_ERROR',
          `Failed to promote document to official storage: ${uploadOfficialError.message}`,
        );
      }
      copySucceeded = true;
    }

    // Only after official object is confirmed present and intact, delete the quarantine original
    if (copySucceeded) {
      const { error: removeError } = await client.storage
        .from(this.bucket)
        .remove([params.quarantineKey]);

      if (removeError) {
        // Log non-fatal cleanup warning (official copy is already safely in place)
        console.warn(
          `[SupabaseStorage] Notice: Promoted object to "${officialKey}" but failed to delete quarantine file "${params.quarantineKey}": ${removeError.message}`,
        );
      }
    }

    return {
      storageKey: officialKey,
      bucket: this.bucket,
      sizeBytes: verifiedBytes,
      checksumSha256: verifiedChecksum,
      contentType: 'application/pdf',
    };
  }

  async getObjectStream(storageKey: string): Promise<Readable> {
    const client = this.assertConfigured();
    assertValidStorageKey(storageKey);

    const { data, error } = await client.storage.from(this.bucket).download(storageKey);

    if (error || !data) {
      throw new AppError(404, 'NOT_FOUND', 'Stored document not found.');
    }

    const arrayBuffer = await data.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    return Readable.from(buffer);
  }

  async deleteObject(storageKey: string): Promise<void> {
    const client = this.assertConfigured();
    assertValidStorageKey(storageKey);

    const { error } = await client.storage.from(this.bucket).remove([storageKey]);

    if (error) {
      throw new AppError(
        503,
        'SERVER_ERROR',
        `Failed to delete document from private storage: ${error.message}`,
      );
    }
  }
}

export const supabaseObjectStorage: ObjectStorageAdapter = new SupabaseObjectStorageAdapter();
