import type { Readable } from 'stream';
import { env } from '../config/env';
import { ObjectStorageAdapter, StoredObjectRef } from '../rag/contracts';
import { AppError } from '../utils/apiResponse';

/**
 * Stage 7A Google Cloud Storage (GCS) adapter boundary.
 *
 * Intentionally fail-closed until real GCS bucket credentials are configured
 * in Stage 7B. Never falls back to local disk storage and never returns public URLs.
 */
export class GcsObjectStorageAdapter implements ObjectStorageAdapter {
  readonly provider = 'gcs' as const;

  isConfigured(): boolean {
    return env.gcs.configured;
  }

  private assertConfigured(): void {
    throw new AppError(
      503,
      'SERVER_ERROR',
      this.isConfigured()
        ? 'Google Cloud Storage operations are deferred until Stage 7B.'
        : 'Google Cloud Storage is not configured. Private PDF storage is unavailable.',
    );
  }

  async putQuarantine(_params: {
    collegeId: string;
    documentId: string;
    versionId: string;
    body: Buffer;
    checksumSha256: string;
    contentType: 'application/pdf';
  }): Promise<StoredObjectRef> {
    this.assertConfigured();
    throw new AppError(503, 'SERVER_ERROR', 'Object storage unavailable.');
  }

  async promoteToApproved(_params: {
    quarantineKey: string;
    collegeId: string;
    documentId: string;
    versionId: string;
  }): Promise<StoredObjectRef> {
    this.assertConfigured();
    throw new AppError(503, 'SERVER_ERROR', 'Object storage unavailable.');
  }

  async getObjectStream(_storageKey: string): Promise<Readable> {
    this.assertConfigured();
    throw new AppError(503, 'SERVER_ERROR', 'Object storage unavailable.');
  }

  async deleteObject(_storageKey: string): Promise<void> {
    this.assertConfigured();
  }
}

export const objectStorage: ObjectStorageAdapter = new GcsObjectStorageAdapter();
