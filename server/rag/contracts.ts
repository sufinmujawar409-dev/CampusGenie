import type { Readable } from 'stream';
import {
  CitationRef,
  DocumentChunkEntity,
  DocumentEntity,
  DocumentProcessingState,
} from '../types/domain';

/**
 * Authoritative Stage 7A document-processing lifecycle states.
 */
export const DOCUMENT_PROCESSING_STATES: readonly DocumentProcessingState[] = [
  'NOT_INDEXED',
  'PENDING_SCAN',
  'SCANNING',
  'PENDING_APPROVAL',
  'INDEXING',
  'INDEXED',
  'INDEXING_FAILED',
  'SUPERSEDED',
  'RETIRED',
  'BLOCKED',
] as const;

const ALLOWED_STATE_TRANSITIONS: Record<DocumentProcessingState, readonly DocumentProcessingState[]> =
  {
    NOT_INDEXED: ['PENDING_SCAN', 'SCANNING', 'BLOCKED'],
    PENDING_SCAN: ['SCANNING', 'BLOCKED'],
    SCANNING: ['PENDING_APPROVAL', 'BLOCKED', 'PENDING_SCAN'],
    PENDING_APPROVAL: ['INDEXING', 'BLOCKED', 'RETIRED', 'NOT_INDEXED'],
    INDEXING: ['INDEXED', 'INDEXING_FAILED', 'BLOCKED'],
    INDEXED: ['SUPERSEDED', 'RETIRED'],
    INDEXING_FAILED: ['INDEXING', 'RETIRED', 'BLOCKED'],
    SUPERSEDED: ['PENDING_SCAN', 'RETIRED'],
    RETIRED: ['PENDING_SCAN'],
    BLOCKED: [],
  };

export function isValidProcessingTransition(
  from: DocumentProcessingState,
  to: DocumentProcessingState,
): boolean {
  if (from === to) return true;
  return ALLOWED_STATE_TRANSITIONS[from].includes(to);
}

/**
 * Private object-storage abstraction.
 * - Production provider: Google Cloud Storage ('gcs').
 * - Development-only provider: Local private filesystem ('local', explicitly configured, never used in production).
 * - Future planned option (not installed or implemented in Stage 7B): Supabase Storage.
 * Implementations MUST never expose public URLs, private disk paths, or credentials to clients.
 */
export interface StoredObjectRef {
  storageKey: string;
  bucket: string;
  sizeBytes: number;
  checksumSha256: string;
  contentType: 'application/pdf';
}

export interface ObjectStorageAdapter {
  readonly provider: 'gcs' | 'local' | 'supabase';
  isConfigured(): boolean;
  putQuarantine(params: {
    collegeId: string;
    documentId: string;
    versionId: string;
    body: Buffer;
    checksumSha256: string;
    contentType: 'application/pdf';
  }): Promise<StoredObjectRef>;
  promoteToApproved(params: {
    quarantineKey: string;
    collegeId: string;
    documentId: string;
    versionId: string;
  }): Promise<StoredObjectRef>;
  getObjectStream(storageKey: string): Promise<Readable>;
  deleteObject(storageKey: string): Promise<void>;
}

/**
 * Fail-closed malware-scanning abstraction (selected provider: ClamAV).
 * When the scanner is unreachable, times out, or unconfigured, status MUST be 'FAILED'.
 */
export interface MalwareScanResult {
  status: 'CLEAN' | 'INFECTED' | 'FAILED';
  engine: string;
  signatureVersion: string | null;
  checkedAt: string;
  safeReason: string | null;
}

export interface MalwareScannerAdapter {
  readonly provider: 'clamav';
  isConfigured(): boolean;
  scanBuffer(buffer: Buffer, options?: { fileLabel?: string }): Promise<MalwareScanResult>;
}

/**
 * Page-preserving text extraction contract for text-based PDFs (OCR deferred).
 */
export interface ExtractedPdfPage {
  pageNumber: number; // 1-indexed
  text: string;
  detectedHeading: string | null;
}

export interface ExtractedPdfResult {
  pageCount: number;
  pages: ExtractedPdfPage[];
}

export interface DocumentExtractor {
  extractTextPages(buffer: Buffer): Promise<ExtractedPdfResult>;
}

/**
 * Chunker contract (~2,000 chars target, ~300 chars overlap, preserving page & heading metadata).
 */
export interface TextChunkDraft {
  chunkIndex: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  text: string;
}

export interface ChunkingOptions {
  chunkSizeChars: number;
  chunkOverlapChars: number;
}

export interface ChunkingService {
  chunkPages(pages: ExtractedPdfPage[], options?: Partial<ChunkingOptions>): TextChunkDraft[];
}

/**
 * Gemini embedding contract (selected model: gemini-embedding-2).
 * `verifiedDimensions` remains null until verified live against the provider.
 */
export interface EmbeddingBatchResult {
  model: string;
  dimensions: number;
  vectors: number[][];
}

export interface EmbeddingService {
  readonly model: string;
  readonly proposedDimensions: number;
  readonly verifiedDimensions: number | null;
  isConfigured(): boolean;
  embedDocuments(texts: string[]): Promise<EmbeddingBatchResult>;
  embedQuery(query: string): Promise<{ model: string; dimensions: number; vector: number[] }>;
}

/**
 * Official-college-only RAG retrieval contract.
 * Implementations MUST filter strictly to current approved INDEXED chunks and
 * verify parent documentVersion approval state before returning any passage.
 */
export interface RetrievedPassage {
  chunk: Omit<DocumentChunkEntity, 'embedding'>;
  score: number;
  citation: CitationRef;
}

export interface RagRetrievalOptions {
  topK?: number;
  minSimilarity?: number;
  documentTypes?: Array<DocumentEntity['documentType']>;
  /** Empty means no course access; ALL is passed explicitly for common college information. */
  courseIds?: string[];
}

export interface RagRetrievalService {
  isReady(): boolean;
  retrieveApprovedPassages(
    query: string,
    options?: RagRetrievalOptions,
  ): Promise<RetrievedPassage[]>;
}
