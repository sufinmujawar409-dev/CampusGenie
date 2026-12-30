import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Readable } from 'stream';
import { env, validateLocalStorageRoot } from '../config/env';
import { ObjectStorageAdapter, StoredObjectRef } from '../rag/contracts';
import { validatePdfBuffer } from '../security/pdfValidator';
import { AppError } from '../utils/apiResponse';

const LOCAL_BUCKET_LABEL = 'local-dev-private';
const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const STORAGE_KEY_REGEX =
  /^(quarantine|official)\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}\.pdf$/;

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

export interface LocalDevStorageOptions {
  rootDir?: string;
  isProduction?: boolean;
  explicitProvider?: 'gcs' | 'local';
}

function assertSafeSegment(value: string, label: string): string {
  if (typeof value !== 'string' || !SAFE_SEGMENT_REGEX.test(value)) {
    throw new AppError(400, 'FILE_NOT_ALLOWED', `Invalid ${label} identifier for storage key.`);
  }
  return value;
}

function assertValidStorageKey(storageKey: string): void {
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

function buildKey(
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

function isNodeError(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}

/**
 * Development-only local filesystem implementation of ObjectStorageAdapter.
 *
 * Safeguards:
 * - Refuses to initialize or execute when NODE_ENV=production or when not explicitly selected.
 * - Confines all files strictly inside a private root outside public/, dist/, and src/.
 * - Accepts only server-generated keys matching quarantine|official/{collegeId}/{docId}/{versionId}.pdf.
 * - Rejects symlinks, path traversal, invalid PDFs, and payloads over 20 MB.
 * - Never exposes filesystem paths, public URLs, or storage credentials.
 * - Does NOT perform malware scanning; callers must NEVER mark a file CLEAN without ClamAV.
 */
export class LocalDevObjectStorageAdapter implements ObjectStorageAdapter {
  readonly provider = 'local' as const;
  private readonly rootDir: string;
  private readonly devModeAllowed: boolean;

  constructor(options?: LocalDevStorageOptions) {
    const isProd = options?.isProduction ?? env.isProduction;
    const provider = options?.explicitProvider ?? env.objectStorageProvider;

    if (isProd) {
      throw new Error(
        'LocalDevObjectStorageAdapter is strictly forbidden in production environments.',
      );
    }
    if (provider !== 'local') {
      throw new Error(
        'LocalDevObjectStorageAdapter requires explicit OBJECT_STORAGE_PROVIDER="local" configuration.',
      );
    }

    const candidateRoot = options?.rootDir ?? env.localStorage.rootDir;
    if (!candidateRoot) {
      throw new Error('Local development storage root directory is not configured.');
    }

    this.rootDir = validateLocalStorageRoot(candidateRoot);
    this.devModeAllowed = true;
  }

  isConfigured(): boolean {
    return this.devModeAllowed && !env.isProduction && Boolean(this.rootDir);
  }

  private assertUsable(): void {
    if (!this.devModeAllowed || env.isProduction) {
      throw new AppError(
        503,
        'SERVER_ERROR',
        'Local development object storage is disabled in this environment.',
      );
    }
  }

  private resolveSafeTarget(storageKey: string): string {
    assertValidStorageKey(storageKey);
    const resolvedRoot = path.resolve(this.rootDir);
    const resolvedTarget = path.resolve(resolvedRoot, storageKey);
    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      throw new AppError(400, 'FILE_NOT_ALLOWED', 'Storage path escapes private storage boundary.');
    }
    return resolvedTarget;
  }

  private async ensureRootDirectory(): Promise<string> {
    try {
      await fs.promises.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
      const rootStat = await fs.promises.lstat(this.rootDir);
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        throw new AppError(
          503,
          'SERVER_ERROR',
          'Local development storage root is invalid.',
        );
      }
      return await fs.promises.realpath(this.rootDir);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
    }
  }

  /**
   * Walks every relative path segment beneath rootDir and rejects any symlink.
   * When createDirs is true, creates missing parent directories with mode 0700.
   */
  private async verifySegmentsNoSymlink(
    storageKey: string,
    createDirs: boolean,
  ): Promise<{ realRoot: string; targetPath: string }> {
    const resolvedTarget = this.resolveSafeTarget(storageKey);
    const realRoot = await this.ensureRootDirectory();
    const parts = storageKey.split('/');
    let current = path.resolve(this.rootDir);

    for (let i = 0; i < parts.length; i++) {
      const isLast = i === parts.length - 1;
      current = path.join(current, parts[i]);

      if (!current.startsWith(path.resolve(this.rootDir) + path.sep)) {
        throw new AppError(400, 'FILE_NOT_ALLOWED', 'Storage path escapes private storage boundary.');
      }

      try {
        const st = await fs.promises.lstat(current);
        if (st.isSymbolicLink()) {
          throw new AppError(400, 'FILE_NOT_ALLOWED', 'Symbolic links are not allowed in private storage.');
        }
        if (!isLast && !st.isDirectory()) {
          throw new AppError(503, 'SERVER_ERROR', 'Local development storage layout is corrupted.');
        }
        if (isLast && !st.isFile()) {
          throw new AppError(400, 'FILE_NOT_ALLOWED', 'Target storage entry is not a regular file.');
        }
        const realCurrent = await fs.promises.realpath(current);
        if (!realCurrent.startsWith(realRoot + path.sep)) {
          throw new AppError(400, 'FILE_NOT_ALLOWED', 'Storage path escapes private storage boundary.');
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (isNodeError(err) && err.code === 'ENOENT') {
          if (!isLast && createDirs) {
            try {
              await fs.promises.mkdir(current, { mode: 0o700 });
              const createdReal = await fs.promises.realpath(current);
              if (!createdReal.startsWith(realRoot + path.sep)) {
                throw new AppError(
                  400,
                  'FILE_NOT_ALLOWED',
                  'Storage path escapes private storage boundary.',
                );
              }
            } catch (mkErr) {
              if (mkErr instanceof AppError) throw mkErr;
              throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
            }
            continue;
          }
          continue;
        }
        throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
      }
    }

    return { realRoot, targetPath: resolvedTarget };
  }

  private async writeBufferAtomically(
    targetPath: string,
    body: Buffer,
  ): Promise<void> {
    const dir = path.dirname(targetPath);
    const tmpPath = path.join(dir, `.tmp-${crypto.randomUUID()}`);

    try {
      // Refuse to overwrite an existing version object.
      try {
        await fs.promises.lstat(targetPath);
        throw new AppError(
          409,
          'VALIDATION_ERROR',
          'Storage object already exists for this document version.',
        );
      } catch (statErr) {
        if (statErr instanceof AppError) throw statErr;
        if (!isNodeError(statErr) || statErr.code !== 'ENOENT') {
          throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
        }
      }

      const fh = await fs.promises.open(tmpPath, 'wx', 0o600);
      try {
        await fh.writeFile(body);
        await fh.sync();
      } finally {
        await fh.close();
      }

      // Use hard-link + unlink when available to prevent overwriting concurrent writes.
      try {
        await fs.promises.link(tmpPath, targetPath);
        await fs.promises.unlink(tmpPath).catch(() => undefined);
      } catch (linkErr) {
        if (isNodeError(linkErr) && linkErr.code === 'EEXIST') {
          throw new AppError(
            409,
            'VALIDATION_ERROR',
            'Storage object already exists for this document version.',
          );
        }
        // Fallback only if filesystem lacks hard-link support (re-checked above).
        await fs.promises.rename(tmpPath, targetPath);
      }
    } catch (err) {
      await fs.promises.unlink(tmpPath).catch(() => undefined);
      if (err instanceof AppError) throw err;
      throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
    }
  }

  async putQuarantine(params: {
    collegeId: string;
    documentId: string;
    versionId: string;
    body: Buffer;
    checksumSha256: string;
    contentType: 'application/pdf';
  }): Promise<StoredObjectRef> {
    this.assertUsable();

    const validation = validatePdfBuffer({
      body: params.body,
      contentType: params.contentType,
      expectedChecksumSha256: params.checksumSha256,
    });

    const storageKey = buildKey('quarantine', params.collegeId, params.documentId, params.versionId);
    const { targetPath } = await this.verifySegmentsNoSymlink(storageKey, true);
    await this.writeBufferAtomically(targetPath, params.body);

    return {
      storageKey,
      bucket: LOCAL_BUCKET_LABEL,
      sizeBytes: validation.sizeBytes,
      checksumSha256: validation.checksumSha256,
      contentType: 'application/pdf',
    };
  }

  /**
   * Moves a verified PDF object from quarantine/ to official/.
   * Callers MUST verify a ClamAV CLEAN scan and Admin approval before calling this method.
   */
  async promoteToApproved(params: {
    quarantineKey: string;
    collegeId: string;
    documentId: string;
    versionId: string;
  }): Promise<StoredObjectRef> {
    this.assertUsable();

    const expectedQuarantineKey = buildKey(
      'quarantine',
      params.collegeId,
      params.documentId,
      params.versionId,
    );
    if (params.quarantineKey !== expectedQuarantineKey) {
      throw new AppError(
        400,
        'FILE_NOT_ALLOWED',
        'Quarantine key does not match the specified document version.',
      );
    }

    const officialKey = buildKey('official', params.collegeId, params.documentId, params.versionId);
    const { targetPath: sourcePath } = await this.verifySegmentsNoSymlink(
      expectedQuarantineKey,
      false,
    );

    let fileBuffer: Buffer;
    try {
      const fh = await fs.promises.open(
        sourcePath,
        fs.constants.O_RDONLY | O_NOFOLLOW,
      );
      try {
        const stat = await fh.stat();
        if (!stat.isFile()) {
          throw new AppError(400, 'FILE_NOT_ALLOWED', 'Quarantine object is not a regular file.');
        }
        if (stat.size <= 0 || stat.size > env.maxPdfBytes) {
          throw new AppError(
            400,
            'FILE_NOT_ALLOWED',
            'Quarantine PDF size is invalid or exceeds the 20 MB limit.',
          );
        }
        fileBuffer = await fh.readFile();
      } finally {
        await fh.close();
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (isNodeError(err) && err.code === 'ENOENT') {
        throw new AppError(404, 'NOT_FOUND', 'Quarantine PDF file was not found.');
      }
      if (isNodeError(err) && err.code === 'ELOOP') {
        throw new AppError(400, 'FILE_NOT_ALLOWED', 'Symbolic links are not allowed in private storage.');
      }
      throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
    }

    const validation = validatePdfBuffer({
      body: fileBuffer,
      contentType: 'application/pdf',
    });

    const { targetPath: officialPath } = await this.verifySegmentsNoSymlink(officialKey, true);
    await this.writeBufferAtomically(officialPath, fileBuffer);

    // Clean up promoted quarantine copy so stale unapproved copies do not remain.
    await fs.promises.unlink(sourcePath).catch(() => undefined);

    return {
      storageKey: officialKey,
      bucket: LOCAL_BUCKET_LABEL,
      sizeBytes: validation.sizeBytes,
      checksumSha256: validation.checksumSha256,
      contentType: 'application/pdf',
    };
  }

  async getObjectStream(storageKey: string): Promise<Readable> {
    this.assertUsable();
    const { realRoot, targetPath } = await this.verifySegmentsNoSymlink(storageKey, false);

    let fh: fs.promises.FileHandle;
    try {
      fh = await fs.promises.open(targetPath, fs.constants.O_RDONLY | O_NOFOLLOW);
    } catch (err) {
      if (isNodeError(err) && err.code === 'ENOENT') {
        throw new AppError(404, 'NOT_FOUND', 'Stored PDF file was not found.');
      }
      if (isNodeError(err) && err.code === 'ELOOP') {
        throw new AppError(400, 'FILE_NOT_ALLOWED', 'Symbolic links are not allowed in private storage.');
      }
      throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
    }

    try {
      const stat = await fh.stat();
      if (!stat.isFile()) {
        throw new AppError(400, 'FILE_NOT_ALLOWED', 'Target storage entry is not a regular file.');
      }
      const realTarget = await fs.promises.realpath(targetPath);
      if (!realTarget.startsWith(realRoot + path.sep)) {
        throw new AppError(400, 'FILE_NOT_ALLOWED', 'Storage path escapes private storage boundary.');
      }
      return fh.createReadStream({ autoClose: true });
    } catch (err) {
      await fh.close().catch(() => undefined);
      if (err instanceof AppError) throw err;
      throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    this.assertUsable();
    const { targetPath } = await this.verifySegmentsNoSymlink(storageKey, false);

    try {
      const st = await fs.promises.lstat(targetPath);
      if (st.isSymbolicLink() || !st.isFile()) {
        throw new AppError(400, 'FILE_NOT_ALLOWED', 'Target storage entry is not a regular file.');
      }
      await fs.promises.unlink(targetPath);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (isNodeError(err) && err.code === 'ENOENT') {
        return;
      }
      throw new AppError(503, 'SERVER_ERROR', 'Local development storage is unavailable.');
    }
  }
}
