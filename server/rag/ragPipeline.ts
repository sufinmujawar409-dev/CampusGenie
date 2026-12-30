import { env } from '../config/env';
import { getRepository } from '../repositories';
import { getObjectStorage } from '../storage';
import { CitationRef, DocumentEntity } from '../types/domain';
import { AppError } from '../utils/apiResponse';
import { chunker } from './chunker';
import { RagRetrievalOptions, RetrievedPassage, TextChunkDraft } from './contracts';
import { embeddingService } from './embeddingService';
import { pdfExtractor } from './pdfExtractor';

export interface ProcessDocumentResult {
  status: 'indexed' | 'already_indexed';
  chunkCount: number;
  pageCount: number;
  embeddingModel: string;
  embeddingDimensions: number;
}

export function isRagReady(): boolean {
  return embeddingService.isConfigured();
}

export async function processApprovedDocument(
  documentId: string,
  versionId: string,
  options?: { forceReindex?: boolean },
): Promise<ProcessDocumentResult> {
  const repo = getRepository();
  const doc = await repo.findDocumentById(documentId);
  if (!doc) {
    throw new AppError(404, 'NOT_FOUND', `Document ${documentId} not found for RAG processing.`);
  }

  const version = doc.versions.find((v) => v.versionId === versionId);
  if (!version) {
    throw new AppError(404, 'NOT_FOUND', `Version ${versionId} not found for RAG processing.`);
  }

  // Strict governance guard: NEVER process unapproved, rejected, blocked, retired, or unverified versions.
  const ineligibleVerification = new Set([
    'PRELIMINARY_RESEARCH',
    'NOT_YET_VERIFIED',
    'UNAVAILABLE',
  ]);
  const docVerif = doc.verificationStatus ?? null;
  const verVerif = version.verificationStatus ?? null;

  if (
    doc.approvalStatus !== 'APPROVED' ||
    version.approvalStatus !== 'APPROVED' ||
    !version.isCurrentApproved ||
    doc.processingState === 'BLOCKED' ||
    doc.processingState === 'RETIRED' ||
    version.processingState === 'BLOCKED' ||
    version.processingState === 'RETIRED' ||
    version.processingState === 'SUPERSEDED' ||
    (docVerif && ineligibleVerification.has(docVerif)) ||
    (verVerif && ineligibleVerification.has(verVerif))
  ) {
    throw new AppError(
      409,
      'VALIDATION_ERROR',
      'Only the current APPROVED, active, and officially verified document version can be indexed for RAG.',
    );
  }

  // Duplicate/concurrency protection: prevent re-indexing an already active version.
  if (version.processingState === 'INDEXING') {
    throw new AppError(
      409,
      'VALIDATION_ERROR',
      'Document version is currently being indexed. Please wait for processing to finish.',
    );
  }

  if (version.processingState === 'INDEXED' && !options?.forceReindex) {
    const existingCount = await repo.countChunksForVersion(doc.id, version.versionId);
    if (existingCount > 0) {
      return {
        status: 'already_indexed',
        chunkCount: existingCount,
        pageCount: version.pageCount ?? 1,
        embeddingModel: version.embeddingModel ?? embeddingService.model,
        embeddingDimensions: version.embeddingDimensions ?? embeddingService.proposedDimensions,
      };
    }
  }

  const now = new Date().toISOString();

  await repo.updateDocumentProcessingState(documentId, versionId, {
    processingState: 'INDEXING',
    lastErrorCode: null,
    updatedAt: now,
  });

  try {
    let drafts: TextChunkDraft[] = [];
    let pageCount = 1;

    if (doc.sourceType === 'MANUAL') {
      drafts = chunker.chunkManualEntry({
        documentId: doc.id,
        versionId: version.versionId,
        versionNumber: version.versionNumber,
        title: doc.title,
        description: doc.description || '',
        documentType: doc.documentType,
        sourceTitle: version.sourceTitle,
        sourceTypeRef: version.sourceTypeRef,
        sourceUrl: version.sourceUrl,
        pageOrSection: version.pageOrSection,
        verificationNotes: version.verificationNotes,
      });
      pageCount = 1;
    } else {
      const storage = getObjectStorage();
      if (!storage.isConfigured()) {
        throw new AppError(
          503,
          'SERVER_ERROR',
          'Object storage is not configured for PDF text extraction.',
        );
      }
      const stream = await storage.getObjectStream(version.storageKey);
      const chunksBuf: Buffer[] = [];
      for await (const chunk of stream) {
        chunksBuf.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const pdfBuffer = Buffer.concat(chunksBuf);

      const extracted = await pdfExtractor.extractTextPages(pdfBuffer);
      pageCount = extracted.pageCount;
      drafts = chunker.chunkPages(extracted.pages);
    }

    if (drafts.length === 0) {
      throw new AppError(
        422,
        'FILE_NOT_ALLOWED',
        'No extractable text chunks could be created from this document.',
      );
    }

    const chunkEntities = chunker.toEntities({
      documentId: doc.id,
      versionId: version.versionId,
      versionNumber: version.versionNumber,
      documentTitle: doc.title,
      documentType: doc.documentType,
      courseId: doc.courseId ?? 'ALL',
      sourceType: doc.sourceType ?? 'PDF',
      drafts,
    });

    const texts = chunkEntities.map((c) => c.text);
    const embeddingResult = await embeddingService.embedDocuments(texts);

    for (let i = 0; i < chunkEntities.length; i++) {
      chunkEntities[i].embedding = embeddingResult.vectors[i];
      chunkEntities[i].embeddingModel = embeddingResult.model;
      chunkEntities[i].embeddingDimensions = embeddingResult.dimensions;
    }

    // Atomic stage + promote (clears any previous staged drafts; supersedes prior approved versions).
    await repo.deleteStagedChunksForVersion(doc.id, version.versionId);
    await repo.stageDocumentChunks(chunkEntities);

    const activatedAt = new Date().toISOString();
    await repo.activateDocumentVersionChunks({
      documentId: doc.id,
      versionId: version.versionId,
      activatedAt,
    });

    await repo.updateDocumentProcessingState(doc.id, version.versionId, {
      processingState: 'INDEXED',
      embeddingModel: embeddingResult.model,
      embeddingDimensions: embeddingResult.dimensions,
      chunkCount: chunkEntities.length,
      pageCount,
      lastErrorCode: null,
      updatedAt: activatedAt,
    });

    return {
      status: 'indexed',
      chunkCount: chunkEntities.length,
      pageCount,
      embeddingModel: embeddingResult.model,
      embeddingDimensions: embeddingResult.dimensions,
    };
  } catch (err) {
    const errorCode = err instanceof AppError ? err.code : 'INDEXING_FAILED';
    const errorMsg = err instanceof Error ? err.message : String(err);
    await repo
      .deleteStagedChunksForVersion(doc.id, version.versionId)
      .catch(() => undefined);
    await repo
      .updateDocumentProcessingState(doc.id, version.versionId, {
        processingState: 'INDEXING_FAILED',
        lastErrorCode: `${errorCode}: ${errorMsg}`.slice(0, 300),
        updatedAt: new Date().toISOString(),
      })
      .catch(() => undefined);
    throw err;
  }
}

export async function retrieveApprovedPassages(
  query: string,
  options?: RagRetrievalOptions,
): Promise<RetrievedPassage[]> {
  const trimmed = query.trim();
  if (!trimmed || !embeddingService.isConfigured()) {
    return [];
  }

  const topK = options?.topK ?? env.rag.topK;
  if (options?.courseIds && options.courseIds.length === 0) return [];
  const minSimilarity = options?.minSimilarity ?? 0.58;

  let queryEmbedding;
  try {
    queryEmbedding = await embeddingService.embedQuery(trimmed);
  } catch (err) {
    console.warn(
      '[CampusGenie RAG] Failed to embed query:',
      err instanceof Error ? err.message : String(err),
    );
    return [];
  }

  const repo = getRepository();
  const { results } = await repo.searchApprovedChunksByVector({
    queryVector: queryEmbedding.vector,
    // Over-fetch before the authoritative parent-document course check below.
    topK: Math.max(topK * (options?.courseIds ? 10 : 2), 8),
    minSimilarity,
    documentTypes: options?.documentTypes,
  });

  if (results.length === 0) {
    return [];
  }

  // Strictly verify parent document & version approval state before returning any passage.
  const docCache = new Map<string, DocumentEntity | null>();
  const verified: RetrievedPassage[] = [];

  for (const { chunk, score } of results) {
    if (!chunk.isCurrentApproved || chunk.indexingState !== 'INDEXED') continue;

    if (!docCache.has(chunk.documentId)) {
      docCache.set(chunk.documentId, await repo.findDocumentById(chunk.documentId));
    }
    const parentDoc = docCache.get(chunk.documentId);
    if (!parentDoc || parentDoc.approvalStatus !== 'APPROVED') continue;
    // Legacy documents without course metadata remain college-wide (ALL).
    // Student callers pass only their assigned course plus ALL; no UI-supplied course is trusted.
    if (options?.courseIds && !options.courseIds.includes(parentDoc.courseId ?? 'ALL')) continue;
    if (parentDoc.processingState === 'BLOCKED' || parentDoc.processingState === 'RETIRED') {
      continue;
    }

    const activeVer = parentDoc.versions.find(
      (v) => v.versionId === chunk.versionId && v.versionId === parentDoc.currentVersionId,
    );
    const ineligibleVerification = new Set([
      'PRELIMINARY_RESEARCH',
      'NOT_YET_VERIFIED',
      'UNAVAILABLE',
    ]);
    if (
      !activeVer ||
      activeVer.approvalStatus !== 'APPROVED' ||
      !activeVer.isCurrentApproved ||
      activeVer.processingState === 'BLOCKED' ||
      activeVer.processingState === 'RETIRED' ||
      activeVer.processingState === 'SUPERSEDED' ||
      (parentDoc.verificationStatus && ineligibleVerification.has(parentDoc.verificationStatus)) ||
      (activeVer.verificationStatus && ineligibleVerification.has(activeVer.verificationStatus))
    ) {
      continue;
    }

    const { embedding: _emb, ...chunkWithoutEmbedding } = chunk;
    const excerpt =
      chunk.text.length > 260 ? `${chunk.text.slice(0, 260).trim()}…` : chunk.text;
    const citation: CitationRef = {
      sourceId: chunk.documentId,
      documentTitle: parentDoc.title,
      version: `v${chunk.versionNumber}`,
      pageNumber: chunk.pageNumber ?? undefined,
      sectionTitle:
        activeVer.pageOrSection || chunk.sectionTitle || undefined,
      excerpt,
      previewUrl: `/api/v1/knowledge/sources/${encodeURIComponent(chunk.documentId)}`,
    };

    verified.push({
      chunk: chunkWithoutEmbedding,
      score,
      citation,
    });

    if (verified.length >= topK) break;
  }

  return verified;
}
