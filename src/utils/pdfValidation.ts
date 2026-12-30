import { MAX_PDF_BYTES } from '../types/campusgenie';

export interface PdfValidationResult {
  valid: boolean;
  fileName: string;
  fileSizeBytes: number;
  reason?: string;
}

/**
 * Local client-side PDF pre-check for Stage 3 preview.
 * IMPORTANT: Client-side checks improve UX only. They do NOT replace server-side
 * MIME/signature verification, quarantine storage, or backend malware scanning.
 */
export async function validatePdfLocally(file: File): Promise<PdfValidationResult> {
  const base = { fileName: file.name, fileSizeBytes: file.size };

  if (!file.name.toLowerCase().endsWith('.pdf')) {
    return {
      ...base,
      valid: false,
      reason: 'Rejected: Version 1 accepts .pdf files only.',
    };
  }

  if (file.size === 0) {
    return {
      ...base,
      valid: false,
      reason: 'Rejected: Selected file is empty (0 bytes).',
    };
  }

  if (file.size > MAX_PDF_BYTES) {
    return {
      ...base,
      valid: false,
      reason: 'Rejected: File exceeds the 20 MB maximum upload limit.',
    };
  }

  try {
    const headerBuffer = await file.slice(0, 5).arrayBuffer();
    const bytes = new Uint8Array(headerBuffer);
    const signature = String.fromCharCode(...bytes);
    if (signature !== '%PDF-') {
      return {
        ...base,
        valid: false,
        reason: 'Rejected: File content does not begin with a valid PDF signature (%PDF-).',
      };
    }
    return { ...base, valid: true };
  } catch {
    return {
      ...base,
      valid: false,
      reason: 'Could not read file header for local PDF validation.',
    };
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
