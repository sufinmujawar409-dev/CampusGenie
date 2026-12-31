import { env } from '../config/env';
import { getRepository } from '../repositories';
import { getObjectStorage } from '../storage';
import { CitationRef, DocumentEntity, SyllabusVersionEntity } from '../types/domain';
import { AppError } from '../utils/apiResponse';
import { chunker } from './chunker';
import { RagRetrievalOptions, RetrievedPassage, TextChunkDraft } from './contracts';
import { embeddingService } from './embeddingService';
import { pdfExtractor } from './pdfExtractor';


/**
 * Return only PDF pages that belong to currently published semester snapshots
 * for this exact source document version. This keeps replaced semesters from
 * leaking back into RAG when a combined PDF is shared by several semesters.
 */
export function getPublishedSyllabusPageSet(
  versions: Array<Pick<SyllabusVersionEntity, 'documentId' | 'documentVersionId' | 'status' | 'semester'>>,
  documentId: string,
  documentVersionId: string,
): Set<number> {
  const pages = new Set<number>();
  for (const version of versions) {
    if (
      version.documentId !== documentId ||
      version.documentVersionId !== documentVersionId ||
      version.status !== 'PUBLISHED'
    ) continue;

    for (const page of version.semester.sourcePages ?? []) {
      if (Number.isInteger(page) && page > 0) pages.add(page);
    }
    for (const subject of version.semester.subjects ?? []) {
      for (const page of subject.sourcePages ?? []) {
        if (Number.isInteger(page) && page > 0) pages.add(page);
      }
      for (const unit of subject.units ?? []) {
        for (const page of unit.sourcePages ?? []) {
          if (Number.isInteger(page) && page > 0) pages.add(page);
        }
      }
    }
  }
  return pages;
}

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
      courseId: doc.courseId ?? 'UNASSIGNED',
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

  const retrievalStartedAt = Date.now();
  let embeddingMs = 0;
  let vectorSearchMs = 0;
  let queryEmbedding: Awaited<ReturnType<typeof embeddingService.embedQuery>>;
  try {
    const embeddingStartedAt = Date.now();
    queryEmbedding = await embeddingService.embedQuery(trimmed);
    embeddingMs = Date.now() - embeddingStartedAt;
  } catch (err) {
    console.warn(
      '[CampusGenie RAG] Failed to embed query:',
      err instanceof Error ? err.message : String(err),
    );
    return [];
  }

  const repo = getRepository();
  const vectorSearchStartedAt = Date.now();
  const { results, engine } = await repo.searchApprovedChunksByVector({
    queryVector: queryEmbedding.vector,
    topK: Math.max(topK * 2, 8),
    minSimilarity,
    documentTypes: options?.documentTypes,
    courseIds: options?.courseIds,
  });
  vectorSearchMs = Date.now() - vectorSearchStartedAt;

  if (results.length === 0) {
    console.info(`[CampusGenie RAG] retrieval embeddingMs=${embeddingMs} vectorSearchMs=${vectorSearchMs} verificationMs=0 totalMs=${Date.now() - retrievalStartedAt} engine=${engine} candidates=0 verified=0`);
    return [];
  }
  const verificationStartedAt = Date.now();

  // Strictly verify parent document & version approval state before returning any passage.
  const docCache = new Map<string, DocumentEntity | null>();
  const syllabusPageCache = new Map<string, Set<number>>();
  const verified: RetrievedPassage[] = [];

  for (const { chunk, score } of results) {
    if (!chunk.isCurrentApproved || chunk.indexingState !== 'INDEXED') continue;

    if (!docCache.has(chunk.documentId)) {
      docCache.set(chunk.documentId, await repo.findDocumentById(chunk.documentId));
    }
    const parentDoc = docCache.get(chunk.documentId);
    if (!parentDoc || parentDoc.approvalStatus !== 'APPROVED') continue;
    // Fail closed: missing course metadata is NOT treated as college-wide.
    // Admin must classify legacy documents as BCA, BBA, BCOM, or ALL before students can retrieve them.
    if (options?.courseIds && (!parentDoc.courseId || !options.courseIds.includes(parentDoc.courseId))) continue;
    if (parentDoc.documentType === 'Subject Material') {
      // A subject PDF is usable only while its exact subject and semester remain published.
      // This prevents archived or replaced academic records from remaining in chatbot answers.
      if (!parentDoc.subjectId || !parentDoc.semesterId || !parentDoc.courseId) continue;
      const [subject, semester, course] = await Promise.all([
        repo.findAcademicSubjectById(parentDoc.subjectId),
        repo.findAcademicSemesterById(parentDoc.semesterId),
        repo.findAcademicCourseById(parentDoc.courseId),
      ]);
      if (!subject || !semester || !course || course.status !== 'ACTIVE' ||
          subject.courseId !== parentDoc.courseId || subject.semesterId !== parentDoc.semesterId ||
          semester.courseId !== parentDoc.courseId || semester.publicationStatus !== 'APPROVED' ||
          subject.publicationStatus !== 'APPROVED' ||
          (subject.syllabusVersionId ?? null) !== (semester.currentSyllabusVersionId ?? null)) continue;
    }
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

    // Syllabus PDFs can contain several semesters. Only retain pages referenced
    // by semester snapshots that are still PUBLISHED for this exact PDF version.
    // Missing page metadata fails closed rather than exposing stale syllabus text.
    if (parentDoc.documentType === 'Syllabus') {
      const pageCacheKey = `${chunk.documentId}:${chunk.versionId}`;
      if (!syllabusPageCache.has(pageCacheKey)) {
        const syllabusVersions = await repo.listSyllabusVersions({ documentId: chunk.documentId });
        syllabusPageCache.set(
          pageCacheKey,
          getPublishedSyllabusPageSet(syllabusVersions, chunk.documentId, chunk.versionId),
        );
      }
      const allowedPages = syllabusPageCache.get(pageCacheKey)!;
      if (chunk.pageNumber === null || !allowedPages.has(chunk.pageNumber)) continue;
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

  const verificationMs = Date.now() - verificationStartedAt;
  console.info(`[CampusGenie RAG] retrieval embeddingMs=${embeddingMs} vectorSearchMs=${vectorSearchMs} verificationMs=${verificationMs} totalMs=${Date.now() - retrievalStartedAt} engine=${engine} candidates=${results.length} verified=${verified.length}`);
  return verified;
}
