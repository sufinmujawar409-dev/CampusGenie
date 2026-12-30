import crypto from 'crypto';
import { env } from '../config/env';
import { AppError } from '../utils/apiResponse';

const PDF_HEADER_REGEX = /^%PDF-(1\.[0-7]|2\.0)(?:\r|\n|\r\n)/;
const PDF_EOF_WINDOW_BYTES = 2048;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export interface PdfValidationInput {
  body: Buffer;
  contentType?: string;
  fileName?: string;
  expectedChecksumSha256?: string;
  maxBytes?: number;
}

export interface PdfValidationResult {
  sizeBytes: number;
  checksumSha256: string;
  pdfVersion: string;
}

/**
 * Validates that an uploaded buffer is a well-formed, non-empty PDF within the
 * configured size limit (20 MB default). Throws AppError(400, 'FILE_NOT_ALLOWED')
 * on any failed check.
 *
 * Note: Structural validation does NOT replace malware scanning. Documents
 * MUST remain quarantined and never be marked CLEAN without ClamAV verification.
 */
export function validatePdfBuffer(input: PdfValidationInput): PdfValidationResult {
  const { body, contentType, fileName, expectedChecksumSha256 } = input;
  const maxBytes = input.maxBytes ?? env.maxPdfBytes;

  if (contentType !== undefined && contentType !== 'application/pdf') {
    throw new AppError(400, 'FILE_NOT_ALLOWED', 'Only application/pdf files are allowed.');
  }

  if (fileName !== undefined) {
    const trimmed = fileName.trim();
    if (
      !trimmed ||
      trimmed.includes('\0') ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('..') ||
      !trimmed.toLowerCase().endsWith('.pdf')
    ) {
      throw new AppError(
        400,
        'FILE_NOT_ALLOWED',
        'Invalid PDF filename. Only plain .pdf filenames are allowed.',
      );
    }
  }

  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw new AppError(400, 'FILE_NOT_ALLOWED', 'PDF file payload is empty or invalid.');
  }

  if (body.length > maxBytes) {
    throw new AppError(
      400,
      'FILE_NOT_ALLOWED',
      `PDF exceeds the maximum allowed size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
    );
  }

  // Require PDF magic header at byte 0 with a supported PDF version (1.0-1.7 or 2.0).
  const headerSlice = body.subarray(0, Math.min(body.length, 32)).toString('ascii');
  const headerMatch = PDF_HEADER_REGEX.exec(headerSlice);
  if (!headerMatch) {
    throw new AppError(
      400,
      'FILE_NOT_ALLOWED',
      'File signature does not match a valid PDF document.',
    );
  }

  // Require %%EOF trailer marker within the trailing 2 KB window.
  const tailStart = Math.max(0, body.length - PDF_EOF_WINDOW_BYTES);
  const tailSlice = body.subarray(tailStart).toString('latin1');
  if (!tailSlice.includes('%%EOF')) {
    throw new AppError(
      400,
      'FILE_NOT_ALLOWED',
      'PDF structure is incomplete or truncated (missing EOF marker).',
    );
  }

  const checksumSha256 = crypto.createHash('sha256').update(body).digest('hex');

  if (expectedChecksumSha256 !== undefined) {
    const normalizedExpected = expectedChecksumSha256.trim().toLowerCase();
    if (!SHA256_HEX_REGEX.test(normalizedExpected) || normalizedExpected !== checksumSha256) {
      throw new AppError(
        400,
        'FILE_NOT_ALLOWED',
        'PDF checksum verification failed.',
      );
    }
  }

  return {
    sizeBytes: body.length,
    checksumSha256,
    pdfVersion: headerMatch[1],
  };
}
