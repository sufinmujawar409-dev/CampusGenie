import crypto from 'crypto';
import { Router, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { sensitiveActionLimiter } from '../middleware/rateLimit';
import { StoredObjectRef } from '../rag/contracts';
import { processApprovedDocument } from '../rag/ragPipeline';
import { getRepository } from '../repositories';
import { DuplicateResourceError } from '../repositories/interfaces';
import { validatePdfBuffer } from '../security/pdfValidator';
import { getObjectStorage } from '../storage';
import { AcademicSemesterEntity, AcademicSubjectEntity, COLLEGE_ID, SyllabusVersionEntity, SubjectClassification } from '../types/domain';
import { AppError, MISSING_DOC_MESSAGE, sendError, sendSuccess } from '../utils/apiResponse';
import { recordAudit } from '../utils/helpers';
import { toPublicDocument } from '../utils/security';
import { generateChatReply } from '../ai/chatService';
import { extractSyllabusFromTextPages } from '../academics/syllabusAiExtractor';
import { validateSyllabusExtraction } from '../academics/syllabusSchema';
import { pdfExtractor } from '../rag/pdfExtractor';
import {
  classifyLegacyDocumentSchema,
  createManualEntrySchema,
  knowledgeAskSchema,
  submitDocumentMetaSchema,
  updateManualEntrySchema,
  uploadDocumentHeadersSchema,
} from '../utils/validation';

export const knowledgeRouter = Router();
export const documentsRouter = Router();

knowledgeRouter.use(requireAuth);
documentsRouter.use(requireAuth);

async function readBoundedPdfStream(
  req: AuthenticatedRequest,
  maxBytes: number,
): Promise<Buffer> {
  const rawContentType = req.headers['content-type'];
  const mimeType =
    typeof rawContentType === 'string' ? rawContentType.split(';')[0].trim().toLowerCase() : '';
  if (mimeType !== 'application/pdf') {
    throw new AppError(
      400,
      'FILE_NOT_ALLOWED',
      'Only raw application/pdf binary uploads are accepted.',
    );
  }

  const rawContentLength = req.headers['content-length'];
  if (rawContentLength !== undefined) {
    const lengthHeader = typeof rawContentLength === 'string' ? rawContentLength.trim() : '';
    if (!/^\d+$/.test(lengthHeader)) {
      throw new AppError(400, 'FILE_NOT_ALLOWED', 'Invalid Content-Length header.');
    }
    const declaredLength = Number(lengthHeader);
    if (!Number.isSafeInteger(declaredLength) || declaredLength <= 0) {
      throw new AppError(400, 'FILE_NOT_ALLOWED', 'Uploaded PDF body must not be empty.');
    }
    if (declaredLength > maxBytes) {
      throw new AppError(
        400,
        'FILE_NOT_ALLOWED',
        `PDF exceeds the maximum allowed size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
      );
    }
  }

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let ended = false;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('aborted', onAborted);
      req.off('close', onClose);
      req.off('error', onError);
    };

    const fail = (err: AppError) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      cleanup();
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        req.pause();
        fail(
          new AppError(
            400,
            'FILE_NOT_ALLOWED',
            `PDF exceeds the maximum allowed size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
          ),
        );
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      ended = true;
      if (settled) return;
      settled = true;
      cleanup();
      if (totalBytes === 0) {
        reject(new AppError(400, 'FILE_NOT_ALLOWED', 'Uploaded PDF body is empty.'));
        return;
      }
      resolve(Buffer.concat(chunks, totalBytes));
    };

    const onAborted = () => {
      fail(new AppError(400, 'VALIDATION_ERROR', 'PDF upload stream was interrupted.'));
    };

    const onClose = () => {
      if (!ended) {
        fail(new AppError(400, 'VALIDATION_ERROR', 'PDF upload stream closed prematurely.'));
      }
    };

    const onError = () => {
      fail(new AppError(400, 'VALIDATION_ERROR', 'Failed to read PDF upload stream.'));
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('aborted', onAborted);
    req.on('close', onClose);
    req.on('error', onError);
  });
}

// RAG knowledge lookup over approved official college knowledge
knowledgeRouter.post('/ask', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = knowledgeAskSchema.parse(req.body);
    const reply = await generateChatReply({
      role: req.user!.role,
      priorMessages: [],
      userContent: parsed.question,
      courseId: req.user!.registeredCourseId,
      assignedCourseIds: req.user!.assignedCourseIds,
    });
    sendSuccess(
      res,
      {
        answer: reply.text,
        citations: reply.citations,
        verified: !reply.missingDoc && !reply.refused && reply.citations.length > 0,
        code: reply.missingDoc ? 'NO_VERIFIED_SOURCE' : reply.refused ? 'FORBIDDEN' : undefined,
      },
      'Knowledge query processed',
    );
  } catch (err) {
    next(err);
  }
});

knowledgeRouter.get('/sources/:sourceId', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const doc = await getRepository().findDocumentById(req.params.sourceId);
    if (
      !doc ||
      doc.approvalStatus !== 'APPROVED' ||
      (req.user!.role === 'STUDENT' && (!doc.courseId || ![req.user!.registeredCourseId, 'ALL'].includes(doc.courseId))) ||
      (req.user!.role === 'TEACHER' && (!doc.courseId || ![...(req.user!.assignedCourseIds ?? []), 'ALL'].includes(doc.courseId)))
    ) {
      sendError(res, 404, 'NOT_FOUND', 'Verified source not found.');
      return;
    }
    if (req.user!.role === 'STUDENT' && doc.documentType === 'Subject Material') {
      const [subject, semester, course] = await Promise.all([
        doc.subjectId ? getRepository().findAcademicSubjectById(doc.subjectId) : null,
        doc.semesterId ? getRepository().findAcademicSemesterById(doc.semesterId) : null,
        doc.courseId ? getRepository().findAcademicCourseById(doc.courseId) : null,
      ]);
      if (!subject || !semester || !course || course.status !== 'ACTIVE' ||
          subject.id !== doc.subjectId || subject.courseId !== doc.courseId ||
          subject.semesterId !== doc.semesterId || semester.courseId !== doc.courseId ||
          semester.publicationStatus !== 'APPROVED' || subject.publicationStatus !== 'APPROVED' ||
          (subject.syllabusVersionId ?? null) !== (semester.currentSyllabusVersionId ?? null)) {
        sendError(res, 404, 'NOT_FOUND', 'Verified source not found.');
        return;
      }
    }
    const currentVer = doc.versions.find((v) => v.versionId === doc.currentVersionId);
    sendSuccess(
      res,
      {
        source: {
          id: doc.id,
          title: doc.title,
          description: doc.description,
          documentType: doc.documentType,
          sourceType: doc.sourceType ?? 'PDF',
          version: currentVer ? `v${currentVer.versionNumber}` : 'v1',
          pageCount: currentVer?.pageCount ?? undefined,
          chunkCount: currentVer?.chunkCount ?? undefined,
          processingState: currentVer?.processingState ?? doc.processingState,
          sourceTitle: currentVer?.sourceTitle ?? undefined,
          sourceUrl: currentVer?.sourceUrl ?? undefined,
          pageOrSection: currentVer?.pageOrSection ?? undefined,
        },
      },
      'Verified source retrieved',
    );
  } catch (err) {
    next(err);
  }
});

// Role-scoped knowledge directory:
// - ADMIN sees all submissions
// - TEACHER sees approved documents plus their own submissions
// - STUDENT sees approved documents only
documentsRouter.get('/', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const all = await getRepository().listDocuments();
    const role = req.user!.role;
    const userId = req.user!.id;
    const visible =
      role === 'ADMIN'
        ? all
        : role === 'TEACHER'
          ? all.filter((d) =>
              d.submittedBy === userId ||
              (d.approvalStatus === 'APPROVED' && [ ...(req.user!.assignedCourseIds ?? []), 'ALL' ].includes(d.courseId ?? '')),
            )
          : all.filter((d) =>
              d.approvalStatus === 'APPROVED' &&
              typeof req.user!.registeredCourseId === 'string' &&
              [req.user!.registeredCourseId, 'ALL'].includes(d.courseId ?? ''),
            );
    sendSuccess(
      res,
      { documents: visible.map(toPublicDocument) },
      'Documents retrieved',
    );
  } catch (err) {
    next(err);
  }
});

// Approved PDFs attached to an Academic Hub subject.
documentsRouter.get('/subjects/:subjectId/materials', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const repo = getRepository();
    const subject = await repo.findAcademicSubjectById(req.params.subjectId);
    if (!subject) { sendError(res, 404, 'NOT_FOUND', 'Subject not found.'); return; }
    if (req.user!.role !== 'ADMIN') {
      const [course, semester] = await Promise.all([
        repo.findAcademicCourseById(subject.courseId),
        repo.findAcademicSemesterById(subject.semesterId),
      ]);
      const allowed = req.user!.role === 'STUDENT'
        ? subject.courseId === req.user!.registeredCourseId
        : (req.user!.assignedCourseIds ?? []).includes(subject.courseId);
      if (!course || !semester || !allowed || course.status !== 'ACTIVE' ||
          (req.user!.role === 'STUDENT' && (semester.publicationStatus !== 'APPROVED' ||
            subject.publicationStatus !== 'APPROVED' ||
            (subject.syllabusVersionId ?? null) !== (semester.currentSyllabusVersionId ?? null)))) {
        sendError(res, 404, 'NOT_FOUND', 'Subject not found.');
        return;
      }
    }
    const documents = (await repo.listDocuments()).filter((doc) => {
      if (doc.collegeId !== COLLEGE_ID || doc.documentType !== 'Subject Material' ||
          doc.subjectId !== subject.id || doc.courseId !== subject.courseId ||
          doc.semesterId !== subject.semesterId) return false;
      if (req.user!.role === 'ADMIN') return true;
      // Teachers can track their own pending submissions; students only receive approved materials.
      if (req.user!.role === 'TEACHER' && doc.submittedBy === req.user!.id) return true;
      const currentVersion = doc.versions.find((version) => version.versionId === doc.currentVersionId);
      return doc.approvalStatus === 'APPROVED' &&
        doc.processingState !== 'BLOCKED' && doc.processingState !== 'RETIRED' &&
        currentVersion?.approvalStatus === 'APPROVED' && currentVersion.isCurrentApproved &&
        currentVersion.processingState !== 'BLOCKED' && currentVersion.processingState !== 'RETIRED' &&
        currentVersion.processingState !== 'SUPERSEDED';
    });
    sendSuccess(res, { documents: documents.map(toPublicDocument) }, 'Subject learning materials retrieved');
  } catch (err) { next(err); }
});

// Stage 7D: Secure raw application/pdf binary upload workflow (TEACHER and ADMIN)
documentsRouter.post(
  '/upload',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let claimedChecksum: string | null = null;
    let lockToken: string | null = null;

    try {
      if (req.user!.role === 'TEACHER' && !(req.user!.assignedCourseIds ?? []).includes(String(req.headers['x-doc-course-id'] ?? ''))) {
        sendError(res, 403, 'FORBIDDEN', 'You can upload course documents only for courses assigned by Admin.');
        return;
      }
      const parsedMeta = uploadDocumentHeadersSchema.parse({
        title: req.headers['x-doc-title'],
        description: req.headers['x-doc-description'],
        documentType: req.headers['x-doc-type'],
        courseId: req.headers['x-doc-course-id'] ?? 'ALL',
        fileName: req.headers['x-doc-file-name'],
        semesterId: req.headers['x-doc-semester-id'],
        subjectId: req.headers['x-doc-subject-id'],
        materialType: req.headers['x-doc-material-type'],
      });
      if (parsedMeta.documentType === 'Subject Material') {
        // Teachers may submit subject learning PDFs only for courses explicitly assigned by Admin.
        // All teacher submissions remain PENDING until an Admin approves them.
        if (req.user!.role === 'TEACHER' &&
            !(req.user!.assignedCourseIds ?? []).includes(parsedMeta.courseId)) {
          sendError(res, 403, 'FORBIDDEN', 'You can upload subject PDFs only for courses assigned by Admin.');
          return;
        }
        if (!parsedMeta.semesterId || !parsedMeta.subjectId || !parsedMeta.materialType || parsedMeta.courseId === 'ALL') {
          sendError(res, 400, 'VALIDATION_ERROR', 'Subject materials require a course, semester, subject, and document type.');
          return;
        }
        const [semester, subject] = await Promise.all([
          repo.findAcademicSemesterById(parsedMeta.semesterId),
          repo.findAcademicSubjectById(parsedMeta.subjectId),
        ]);
        if (!semester || !subject || semester.courseId !== parsedMeta.courseId || subject.courseId !== parsedMeta.courseId || subject.semesterId !== semester.id) {
          sendError(res, 400, 'VALIDATION_ERROR', 'The selected semester and subject do not belong to the selected course.');
          return;
        }
      } else if (parsedMeta.semesterId || parsedMeta.subjectId || parsedMeta.materialType) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Semester, subject, and material type can only be set for Subject Material documents.');
        return;
      }
      if (parsedMeta.documentType === 'Syllabus' && req.user!.role !== 'ADMIN') {
        sendError(res, 403, 'FORBIDDEN', 'Only Admin can upload official syllabus PDFs.');
        return;
      }

      const pdfBuffer = await readBoundedPdfStream(req, env.maxPdfBytes);
      const validated = validatePdfBuffer({
        body: pdfBuffer,
        contentType: 'application/pdf',
        fileName: parsedMeta.fileName,
        maxBytes: env.maxPdfBytes,
      });

      const storage = getObjectStorage();
      if (!storage.isConfigured()) {
        sendError(
          res,
          503,
          'SERVER_ERROR',
          'Private object storage is not configured; PDF upload cannot proceed.',
        );
        return;
      }

      const candidateLock = crypto.randomUUID();
      const lockAcquired = await repo.claimUploadChecksum(
        validated.checksumSha256,
        candidateLock,
        req.user!.id,
      );
      if (!lockAcquired) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'An identical PDF upload is already in progress; please try again shortly.',
        );
        return;
      }
      claimedChecksum = validated.checksumSha256;
      lockToken = candidateLock;

      const existing = await repo.findActiveDocumentByChecksum(validated.checksumSha256);
      if (existing) {
        sendError(
          res,
          409,
          'VALIDATION_ERROR',
          'An active or pending document with identical PDF content already exists.',
        );
        return;
      }

      const now = new Date().toISOString();
      const docId = `doc-${crypto.randomUUID()}`;
      const versionId = `ver-${crypto.randomUUID()}`;

      let storedRef: StoredObjectRef;
      try {
        storedRef = await storage.putQuarantine({
          collegeId: COLLEGE_ID,
          documentId: docId,
          versionId,
          body: pdfBuffer,
          checksumSha256: validated.checksumSha256,
          contentType: 'application/pdf',
        });
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          503,
          'SERVER_ERROR',
          'Failed to write uploaded PDF to private quarantine storage.',
        );
      }

      try {
        await repo.createDocument({
          id: docId,
          collegeId: COLLEGE_ID,
          title: parsedMeta.title,
          description: parsedMeta.description,
          documentType: parsedMeta.documentType,
          courseId: parsedMeta.courseId,
          semesterId: parsedMeta.semesterId ?? null,
          subjectId: parsedMeta.subjectId ?? null,
          materialType: parsedMeta.materialType ?? null,
          sourceType: 'PDF',
          submittedBy: req.user!.id,
          approvalStatus: 'PENDING',
          processingState: 'PENDING_APPROVAL',
          currentVersionId: versionId,
          retiredAt: null,
          retiredBy: null,
          lastErrorCode: null,
          versions: [
            {
              versionId,
              versionNumber: 1,
              fileName: parsedMeta.fileName,
              mimeType: 'application/pdf',
              fileSizeBytes: storedRef.sizeBytes,
              checksumSha256: validated.checksumSha256,
              storageKey: storedRef.storageKey,
              submittedBy: req.user!.id,
              approvalStatus: 'PENDING',
              scanStatus: 'NOT_SCANNED_PREVIEW',
              processingState: 'PENDING_APPROVAL',
              scanEngine: null,
              scannedAt: null,
              secondScannedAt: null,
              embeddingModel: null,
              embeddingDimensions: null,
              pageCount: null,
              chunkCount: null,
              lastErrorCode: null,
              retentionExpiresAt: null,
              reviewedBy: null,
              reviewedAt: null,
              rejectionReason: null,
              isCurrentApproved: false,
              createdAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        });
      } catch {
        await storage.deleteObject(storedRef.storageKey).catch(() => undefined);
        await recordAudit({
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'DOCUMENT_UPLOAD_ROLLED_BACK',
          targetType: 'DOCUMENT',
          targetId: docId,
          summary:
            'Rolled back private quarantine PDF object after database persistence failure.',
          requestId: req.requestId,
        }).catch(() => undefined);
        throw new AppError(
          503,
          'SERVER_ERROR',
          'Failed to save document upload metadata; private quarantine file rolled back.',
        );
      }

      let finalDocument = await repo.updateDocumentProcessingState(docId, versionId, {
        processingState: 'PENDING_APPROVAL',
        scanStatus: 'NOT_SCANNED_PREVIEW',
        scanEngine: null,
        scannedAt: null,
        lastErrorCode: null,
        updatedAt: new Date().toISOString(),
      });
      if (!finalDocument) {
        throw new AppError(503, 'SERVER_ERROR', 'Failed to queue uploaded PDF.');
      }

      let indexing: { state: string; chunkCount: number; pageCount: number; error: string | null } | null = null;
      if (req.user!.role === 'ADMIN' && parsedMeta.documentType !== 'Syllabus' && parsedMeta.documentType !== 'Subject Material') {
        // Subject materials always require a separate explicit Admin approval before indexing.
        // Other Admin uploads bypass the approval queue after structural PDF validation.
        const approvalLock = crypto.randomUUID();
        const claimed = await repo.claimDocumentApproval(docId, versionId, approvalLock, new Date().toISOString());
        if (!claimed) {
          throw new AppError(409, 'VALIDATION_ERROR', 'New Admin document could not be promoted automatically.');
        }
        const promoted = await storage.promoteToApproved({
          quarantineKey: storedRef.storageKey,
          collegeId: COLLEGE_ID,
          documentId: docId,
          versionId,
        });
        const reviewedAt = new Date().toISOString();
        const approved = await repo.finalizeDocumentApproval(docId, versionId, approvalLock, {
          reviewedBy: req.user!.id,
          reviewedAt,
          promotedStorageKey: promoted.storageKey,
          secondScannedAt: null,
          scanEngine: 'NOT_PERFORMED',
        });
        if (!approved) {
          throw new AppError(409, 'VALIDATION_ERROR', 'Admin upload was stored but automatic approval could not be finalized.');
        }
        let ragResult: Awaited<ReturnType<typeof processApprovedDocument>> | null = null;
        let ragError: string | null = null;
        try {
          ragResult = await processApprovedDocument(docId, versionId);
        } catch (error) {
          ragError = error instanceof Error ? error.message : String(error);
          console.error(`[RAG Pipeline] Failed processing Admin-uploaded PDF ${docId}:`, ragError);
        }
        const fresh = (await repo.findDocumentById(docId)) ?? approved;
        const freshVersion = fresh.versions.find((version) => version.versionId === versionId);
        finalDocument = fresh;
        indexing = {
          state: freshVersion?.processingState ?? 'INDEXING_FAILED',
          chunkCount: ragResult?.chunkCount ?? 0,
          pageCount: ragResult?.pageCount ?? 0,
          error: ragError,
        };
        await recordAudit({
          actorUserId: req.user!.id,
          actorRole: 'ADMIN',
          action: freshVersion?.processingState === 'INDEXED' ? 'DOCUMENT_ADMIN_AUTO_APPROVED' : 'DOCUMENT_ADMIN_AUTO_APPROVED_INDEX_FAILED',
          targetType: 'DOCUMENT',
          targetId: docId,
          summary: freshVersion?.processingState === 'INDEXED'
            ? `Admin upload auto-approved and indexed (${ragResult?.chunkCount ?? 0} chunks).`
            : 'Admin upload auto-approved; RAG indexing needs retry.',
          requestId: req.requestId,
        });
      } else {
        const isAdminSyllabusImport =
          req.user!.role === 'ADMIN' && parsedMeta.documentType === 'Syllabus';
        await recordAudit({
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: isAdminSyllabusImport
            ? 'SYLLABUS_UPLOADED_PENDING_EXTRACTION'
            : 'DOCUMENT_UPLOADED_PENDING_APPROVAL',
          targetType: 'DOCUMENT',
          targetId: docId,
          summary: isAdminSyllabusImport
            ? `Admin uploaded official syllabus PDF (${storedRef.sizeBytes} bytes) to private quarantine; waiting for text extraction and validation before approval or RAG indexing.`
            : `Teacher uploaded PDF (${parsedMeta.documentType}, ${storedRef.sizeBytes} bytes) to private quarantine; awaiting Admin approval.`,
          requestId: req.requestId,
        });
      }

      const isAdminSyllabusImport =
        req.user!.role === 'ADMIN' && parsedMeta.documentType === 'Syllabus';
      sendSuccess(
        res,
        {
          document: toPublicDocument(finalDocument),
          uploadSummary: {
            checksumSha256: validated.checksumSha256,
            fileSizeBytes: storedRef.sizeBytes,
            quarantined: req.user!.role === 'TEACHER' || isAdminSyllabusImport,
            scanStatus: 'NOT_SCANNED_PREVIEW',
            approvalStatus: req.user!.role === 'ADMIN' && !isAdminSyllabusImport ? 'APPROVED' : 'PENDING',
            processingState: indexing?.state ?? 'PENDING_APPROVAL',
            readyForApproval: req.user!.role === 'TEACHER',
            indexing,
          },
        },
        isAdminSyllabusImport
          ? 'Syllabus PDF uploaded privately. Extract and validate its contents before publishing; RAG indexing has not started.'
          : req.user!.role === 'ADMIN'
            ? 'PDF uploaded and automatically approved; RAG indexing started.'
            : 'PDF uploaded to private quarantine and queued for Admin approval. No malware scan is required.',
        201,
      );
    } catch (err) {
      next(err);
    } finally {
      if (claimedChecksum && lockToken) {
        await repo.releaseUploadChecksum(claimedChecksum, lockToken).catch(() => undefined);
      }
    }
  },
);

// Metadata-only submission for Teacher/Admin (no live PDF storage or malware scanning claimed).
// Internal `storageKey` is strictly stripped from all API responses via toPublicDocument().
documentsRouter.post(
  '/',
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = submitDocumentMetaSchema.parse(req.body);
      if (
        req.user!.role === 'TEACHER' &&
        !(req.user!.assignedCourseIds ?? []).includes(parsed.courseId)
      ) {
        sendError(res, 403, 'FORBIDDEN', 'You can submit document metadata only for courses assigned by Admin.');
        return;
      }
      const now = new Date().toISOString();
      const docId = `doc-${crypto.randomUUID()}`;
      const versionId = `ver-${crypto.randomUUID()}`;

      const document = await getRepository().createDocument({
        id: docId,
        collegeId: COLLEGE_ID,
        title: parsed.title,
        description: parsed.description,
        documentType: parsed.documentType,
        courseId: parsed.courseId,
        sourceType: 'PDF',
        submittedBy: req.user!.id,
        approvalStatus: 'PENDING',
        processingState: 'NOT_INDEXED',
        currentVersionId: versionId,
        retiredAt: null,
        retiredBy: null,
        lastErrorCode: null,
        versions: [
          {
            versionId,
            versionNumber: 1,
            fileName: parsed.fileName,
            mimeType: parsed.mimeType,
            fileSizeBytes: parsed.fileSizeBytes,
            checksumSha256: null,
            storageKey: `private-pending/${COLLEGE_ID}/${docId}/${versionId}.pdf`,
            submittedBy: req.user!.id,
            approvalStatus: 'PENDING',
            scanStatus: 'NOT_SCANNED_PREVIEW',
            processingState: 'NOT_INDEXED',
            scanEngine: null,
            scannedAt: null,
            secondScannedAt: null,
            embeddingModel: null,
            embeddingDimensions: null,
            pageCount: null,
            chunkCount: null,
            lastErrorCode: null,
            retentionExpiresAt: null,
            reviewedBy: null,
            reviewedAt: null,
            rejectionReason: null,
            isCurrentApproved: false,
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'DOCUMENT_METADATA_SUBMITTED',
        targetType: 'DOCUMENT',
        targetId: docId,
        summary: `Submitted PDF metadata (${parsed.documentType}) pending review; no PDF file was uploaded in this request.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          document: toPublicDocument(document),
          liveStorageConnected: false,
        },
        'Document metadata submitted for approval. No PDF file was uploaded in this request, and malware scanning is not required.',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.get(
  '/my-submissions',
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const documents = await getRepository().listDocumentsBySubmitter(req.user!.id);
      sendSuccess(res, { documents: documents.map(toPublicDocument) }, 'Submissions retrieved');
    } catch (err) {
      next(err);
    }
  },
);

// Admin-only syllabus extraction preview. This endpoint does not publish or modify Academic Hub records.
documentsRouter.post(
  '/:id/syllabus-extraction-preview',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const document = await repo.findDocumentById(req.params.id);
      if (!document || document.collegeId !== COLLEGE_ID) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus document not found.');
        return;
      }
      if (document.documentType !== 'Syllabus' || !document.courseId || document.courseId === 'ALL') {
        sendError(res, 422, 'VALIDATION_ERROR', 'Select a course and upload this file as a Syllabus document before extraction.');
        return;
      }
      if (document.approvalStatus === 'REJECTED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'A rejected syllabus PDF cannot be extracted.');
        return;
      }

      const course = await repo.findAcademicCourseById(document.courseId);
      if (!course || course.collegeId !== COLLEGE_ID) {
        sendError(res, 422, 'VALIDATION_ERROR', 'The syllabus document is not linked to a valid CampusGenie course.');
        return;
      }
      const version = document.versions.find((item) =>
        item.versionId === document.currentVersionId && item.approvalStatus !== 'REJECTED',
      );
      if (!version || version.mimeType !== 'application/pdf') {
        sendError(res, 409, 'VALIDATION_ERROR', 'The current approved PDF version could not be found.');
        return;
      }

      const storage = getObjectStorage();
      const stream = await storage.getObjectStream(version.storageKey);
      const buffers: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buffer.length;
        if (totalBytes > env.maxPdfBytes) {
          stream.destroy();
          throw new AppError(413, 'FILE_NOT_ALLOWED', 'The stored syllabus PDF exceeds the configured size limit.');
        }
        buffers.push(buffer);
      }
      const pdfBuffer = Buffer.concat(buffers, totalBytes);
      const extractedPdf = await pdfExtractor.extractTextPages(pdfBuffer);
      const result = await extractSyllabusFromTextPages({
        courseCode: course.code,
        pages: extractedPdf.pages,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'SYLLABUS_EXTRACTION_PREVIEW_CREATED',
        targetType: 'DOCUMENT',
        targetId: document.id,
        summary: `Generated a non-publishing syllabus extraction preview for ${course.code} from ${extractedPdf.pageCount} PDF pages.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          documentId: document.id,
          documentTitle: document.title,
          course: { id: course.id, code: course.code, name: course.name },
          version: { versionId: version.versionId, versionNumber: version.versionNumber, fileName: version.fileName },
          pageCount: extractedPdf.pageCount,
          model: result.model,
          extraction: result.extraction,
          publicationStatus: 'NOT_PUBLISHED',
        },
        'Syllabus extraction preview created. No Academic Hub records were changed.',
      );
    } catch (err) {
      next(err);
    }
  },
);

// Save validated AI extraction as pending semester versions. This never publishes or changes the current Academic Hub syllabus.
documentsRouter.post(
  '/:id/syllabus-import-draft',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const document = await repo.findDocumentById(req.params.id);
      if (!document || document.collegeId !== COLLEGE_ID) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus document not found.');
        return;
      }
      if (document.documentType !== 'Syllabus' || !document.courseId || document.courseId === 'ALL') {
        sendError(res, 422, 'VALIDATION_ERROR', 'Select a course and upload this file as a Syllabus document before saving an extraction.');
        return;
      }
      if (document.approvalStatus === 'REJECTED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'A rejected syllabus PDF cannot be imported.');
        return;
      }

      const course = await repo.findAcademicCourseById(document.courseId);
      if (!course || course.collegeId !== COLLEGE_ID) {
        sendError(res, 422, 'VALIDATION_ERROR', 'The syllabus document is not linked to a valid CampusGenie course.');
        return;
      }
      const documentVersion = document.versions.find((item) =>
        item.versionId === document.currentVersionId && item.approvalStatus !== 'REJECTED',
      );
      if (!documentVersion || documentVersion.mimeType !== 'application/pdf') {
        sendError(res, 409, 'VALIDATION_ERROR', 'The current syllabus PDF version could not be found.');
        return;
      }

      const storage = getObjectStorage();
      if (!storage.isConfigured()) {
        sendError(res, 503, 'SERVER_ERROR', 'Private document storage is unavailable.');
        return;
      }
      const stream = await storage.getObjectStream(documentVersion.storageKey);
      const buffers: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buffer.length;
        if (totalBytes > env.maxPdfBytes) {
          stream.destroy();
          throw new AppError(413, 'FILE_NOT_ALLOWED', 'The stored syllabus PDF exceeds the configured size limit.');
        }
        buffers.push(buffer);
      }

      const extractedPdf = await pdfExtractor.extractTextPages(Buffer.concat(buffers, totalBytes));
      const result = await extractSyllabusFromTextPages({
        courseCode: course.code,
        pages: extractedPdf.pages,
      });

      const savedVersions: SyllabusVersionEntity[] = [];
      for (const semester of result.extraction.semesters) {
        const existingForDocument = await repo.listSyllabusVersions({
          courseId: course.id,
          semesterNumber: semester.semesterNumber,
          documentId: document.id,
        });
        const duplicate = existingForDocument.find((item) => item.documentVersionId === documentVersion.versionId);
        if (duplicate) {
          savedVersions.push(duplicate);
          continue;
        }

        const history = await repo.listSyllabusVersions({
          courseId: course.id,
          semesterNumber: semester.semesterNumber,
        });
        const nextVersionNumber = history.reduce(
          (highest, item) => Math.max(highest, item.versionNumber),
          0,
        ) + 1;
        const now = new Date().toISOString();
        const version: SyllabusVersionEntity = {
          id: `syllabus-ver-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          documentId: document.id,
          documentVersionId: documentVersion.versionId,
          courseId: course.id,
          semesterNumber: semester.semesterNumber,
          versionNumber: nextVersionNumber,
          status: 'PENDING_REVIEW',
          sourceLanguage: result.extraction.sourceLanguage,
          semester,
          createdBy: req.user!.id,
          createdAt: now,
          publishedBy: null,
          publishedAt: null,
          archivedAt: null,
        };
        try {
          savedVersions.push(await repo.createSyllabusVersion(version));
        } catch (err) {
          if (err instanceof DuplicateResourceError) {
            const refreshed = await repo.listSyllabusVersions({
              courseId: course.id,
              semesterNumber: semester.semesterNumber,
              documentId: document.id,
            });
            const sameUpload = refreshed.find((item) => item.documentVersionId === documentVersion.versionId);
            if (sameUpload) {
              savedVersions.push(sameUpload);
              continue;
            }
            throw new AppError(409, 'VALIDATION_ERROR', 'Another syllabus version was saved at the same time. Refresh version history and retry this upload.');
          }
          throw err;
        }
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'SYLLABUS_IMPORT_DRAFT_SAVED',
        targetType: 'DOCUMENT',
        targetId: document.id,
        summary: `Saved ${savedVersions.length} pending semester version(s) for ${course.code}. Existing published syllabus records were not changed.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        {
          documentId: document.id,
          documentTitle: document.title,
          course: { id: course.id, code: course.code, name: course.name },
          pageCount: extractedPdf.pageCount,
          model: result.model,
          warnings: result.extraction.warnings,
          versions: savedVersions,
          semesters: savedVersions.map((version) => ({
            ...version.semester,
            semesterNumber: version.semesterNumber,
            versionId: version.id,
            versionNumber: version.versionNumber,
            status: version.status,
          })),
          publicationStatus: 'NOT_PUBLISHED',
        },
        'Syllabus extraction saved as pending semester version(s). Existing published syllabus remains unchanged.',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

// Admin review endpoints: retrieve and safely correct one semester draft before publication.
documentsRouter.get(
  '/syllabus-versions/:versionId',
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const versions = await getRepository().listSyllabusVersions();
      const version = versions.find((item) => item.id === req.params.versionId);
      if (!version || version.collegeId !== COLLEGE_ID) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus version not found.');
        return;
      }
      const [course, document] = await Promise.all([
        getRepository().findAcademicCourseById(version.courseId),
        getRepository().findDocumentById(version.documentId),
      ]);
      if (!course || !document || document.collegeId !== COLLEGE_ID) {
        sendError(res, 404, 'NOT_FOUND', 'The course or source PDF for this syllabus version no longer exists.');
        return;
      }
      const sourceVersion = document.versions.find((item) => item.versionId === version.documentVersionId);
      sendSuccess(res, {
        version,
        course: { id: course.id, code: course.code, name: course.name },
        source: sourceVersion ? {
          documentId: document.id,
          title: document.title,
          fileName: sourceVersion.fileName,
          versionNumber: sourceVersion.versionNumber,
          pageCount: sourceVersion.pageCount ?? null,
        } : null,
      }, 'Syllabus review details retrieved.');
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.patch(
  '/syllabus-versions/:versionId',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = (await repo.listSyllabusVersions()).find((item) => item.id === req.params.versionId);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus version not found.');
        return;
      }
      if (existing.status !== 'PENDING_REVIEW' && existing.status !== 'NEEDS_CORRECTION') {
        sendError(res, 409, 'VALIDATION_ERROR', 'Only unpublished syllabus drafts can be edited.');
        return;
      }
      const document = await repo.findDocumentById(existing.documentId);
      const sourceVersion = document?.versions.find((item) => item.versionId === existing.documentVersionId);
      if (!document || document.collegeId !== COLLEGE_ID || !sourceVersion || sourceVersion.mimeType !== 'application/pdf') {
        sendError(res, 409, 'VALIDATION_ERROR', 'The original source PDF version is unavailable.');
        return;
      }
      const parsed = validateSyllabusExtraction({
        sourceLanguage: existing.sourceLanguage,
        semesters: [req.body?.semester],
        warnings: [],
      }, Math.max(1, sourceVersion.pageCount ?? 10000));
      const correctedSemester = parsed.semesters[0];
      if (!correctedSemester || correctedSemester.semesterNumber !== existing.semesterNumber || correctedSemester.subjects.length === 0) {
        sendError(res, 422, 'VALIDATION_ERROR', 'The edited semester must keep its semester number and contain at least one subject.');
        return;
      }
      const updated = await repo.updateSyllabusVersion(existing.id, {
        semester: correctedSemester,
        status: 'PENDING_REVIEW',
        correctionReason: null,
      });
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'SYLLABUS_DRAFT_CORRECTED',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Admin corrected the extracted draft for course ${existing.courseId}, semester ${existing.semesterNumber}.`,
        requestId: req.requestId,
      });
      sendSuccess(res, { version: updated }, 'Syllabus draft corrections saved. It remains unpublished.');
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.post(
  '/syllabus-versions/:versionId/needs-correction',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason || reason.length > 1000) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Enter a correction reason (1–1000 characters).');
        return;
      }
      const repo = getRepository();
      const existing = (await repo.listSyllabusVersions()).find((item) => item.id === req.params.versionId);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus version not found.');
        return;
      }
      if (existing.status === 'PUBLISHED' || existing.status === 'ARCHIVED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'A published or archived syllabus version cannot be sent for correction.');
        return;
      }
      const updated = await repo.updateSyllabusVersion(existing.id, { status: 'NEEDS_CORRECTION', correctionReason: reason });
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'SYLLABUS_DRAFT_NEEDS_CORRECTION',
        targetType: 'ACADEMIC',
        targetId: existing.id,
        summary: `Admin requested syllabus corrections: ${reason.slice(0, 300)}`,
        requestId: req.requestId,
      });
      sendSuccess(res, { version: updated, correctionReason: reason }, 'Syllabus draft marked as needing correction. It remains unpublished.');
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.post(
  '/syllabus-versions/:versionId/publish',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    const repo = getRepository();
    let oldSemester: AcademicSemesterEntity | null = null;
    let createdSemesterId: string | null = null;
    const oldSubjects: AcademicSubjectEntity[] = [];
    const newSubjectIds: string[] = [];
    const previousPublishedVersions: SyllabusVersionEntity[] = [];
    let semesterId: string | null = null;
    let sourceDocumentId: string | null = null;
    let sourceVersionId: string | null = null;
    let rollbackVersionId: string | null = null;
    let committed = false;
    try {
      const version = (await repo.listSyllabusVersions()).find((item) => item.id === req.params.versionId);
      if (!version || version.collegeId !== COLLEGE_ID) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus version not found.');
        return;
      }
      rollbackVersionId = version.id;
      if (version.status !== 'PENDING_REVIEW') {
        sendError(res, 409, 'VALIDATION_ERROR', 'Only a reviewed pending syllabus draft can be published.');
        return;
      }
      const draft = version.semester;
      if (!draft.subjects.length || !draft.academicYear?.trim() || !draft.syllabusScheme?.trim()) {
        sendError(res, 422, 'VALIDATION_ERROR', 'This semester is incomplete. Academic year, syllabus scheme, and at least one subject are required before publishing.');
        return;
      }
      const course = await repo.findAcademicCourseById(version.courseId);
      const document = await repo.findDocumentById(version.documentId);
      if (!course || course.collegeId !== COLLEGE_ID || !document || document.collegeId !== COLLEGE_ID ||
          document.documentType !== 'Syllabus' || document.courseId !== course.id) {
        sendError(res, 409, 'VALIDATION_ERROR', 'The course or source syllabus PDF is no longer valid.');
        return;
      }
      const sourceVersion = document.versions.find((item) => item.versionId === version.documentVersionId);
      if (!sourceVersion || sourceVersion.mimeType !== 'application/pdf' || document.currentVersionId !== version.documentVersionId) {
        sendError(res, 409, 'VALIDATION_ERROR', 'The source PDF is not the current document version. Upload and review the current PDF before publishing.');
        return;
      }
      sourceDocumentId = document.id;
      sourceVersionId = sourceVersion.versionId;

      const now = new Date().toISOString();
      const semesters = await repo.listAcademicSemestersByCourse(course.id);
      oldSemester =
        semesters.find((item) => item.semesterNumber === version.semesterNumber && item.publicationStatus === 'APPROVED') ??
        semesters.find((item) =>
          item.semesterNumber === version.semesterNumber &&
          item.academicYear.trim().toLowerCase() === draft.academicYear!.trim().toLowerCase() &&
          item.syllabusScheme.trim().toLowerCase() === draft.syllabusScheme!.trim().toLowerCase(),
        ) ??
        null;
      if (oldSemester) {
        // Keep the current semester untouched while replacement records are staged.
        semesterId = oldSemester.id;
      } else {
        const semester: AcademicSemesterEntity = {
          id: `sem-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          courseId: course.id,
          semesterNumber: version.semesterNumber,
          name: draft.semesterName?.trim() || `Semester ${version.semesterNumber}`,
          academicYear: draft.academicYear.trim(),
          syllabusScheme: draft.syllabusScheme.trim(),
          publicationStatus: 'PENDING',
          verificationStatus: 'VERIFIED_OFFICIAL',
          sourceInfo: {
            sourceTitle: document.title,
            officialUrl: null,
            retrievalDate: now.slice(0, 10),
            syllabusScheme: draft.syllabusScheme.trim(),
            academicYear: draft.academicYear.trim(),
            notes: `Imported from ${sourceVersion.fileName}; syllabus version ${version.versionNumber}.`,
          },
          submittedBy: req.user!.id,
          reviewedBy: null,
          reviewedAt: null,
          rejectionReason: null,
          createdAt: now,
          updatedAt: now,
        };
        await repo.createAcademicSemester(semester);
        semesterId = semester.id;
        createdSemesterId = semester.id;
      }

      oldSubjects.push(...await repo.listAcademicSubjectsBySemester(course.id, semesterId!));

      for (const subject of draft.subjects) {
        const code = subject.code?.trim() || null;
        const classificationText = (subject.category ?? '').toLowerCase();
        const classification: SubjectClassification =
          classificationText.includes('practical') && classificationText.includes('theory') ? 'THEORY_AND_PRACTICAL' :
          classificationText.includes('practical') || subject.practicals.length > 0 ? 'PRACTICAL' :
          classificationText.includes('project') ? 'PROJECT' :
          classificationText.includes('internship') ? 'INTERNSHIP' :
          classificationText.includes('elective') ? 'ELECTIVE' :
          classificationText.includes('language') ? 'LANGUAGE' : 'THEORY';
        const entity: AcademicSubjectEntity = {
          id: `sub-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          courseId: course.id,
          semesterId: semesterId!,
          name: subject.name,
          nameNormalized: subject.name.trim().toLocaleLowerCase(),
          code,
          codeNormalized: code ? code.toLocaleUpperCase() : null,
          description: '',
          credits: subject.credits,
          classification,
          units: subject.units.map((unit) => ({
            unitNumber: unit.unitNumber,
            title: unit.title,
            description: unit.description,
            chapters: unit.chapters,
            hours: unit.hours,
            sourcePages: unit.sourcePages,
          })),
          category: subject.category,
          lectureHours: subject.lectureHours,
          practicalHours: subject.practicalHours,
          tutorialHours: subject.tutorialHours,
          objectives: subject.objectives,
          outcomes: subject.outcomes,
          practicals: subject.practicals,
          assignments: subject.assignments,
          assessment: subject.assessment,
          textbooks: subject.textbooks,
          references: subject.references,
          sourcePages: subject.sourcePages,
          syllabusVersionId: version.id,
          syllabusDocumentId: document.id,
          publicationStatus: 'PENDING',
          verificationStatus: 'VERIFIED_OFFICIAL',
          sourceInfo: {
            sourceTitle: document.title,
            officialUrl: null,
            retrievalDate: now.slice(0, 10),
            syllabusScheme: draft.syllabusScheme.trim(),
            academicYear: draft.academicYear.trim(),
            notes: `Source PDF pages: ${subject.sourcePages.join(', ') || 'not identified'}.`,
          },
          submittedBy: version.createdBy,
          reviewedBy: null,
          reviewedAt: null,
          rejectionReason: null,
          createdAt: now,
          updatedAt: now,
        };
        const saved = await repo.createAcademicSubject(entity);
        newSubjectIds.push(saved.id);
      }

      // Promote the original PDF only after the semester's structured records are staged.
      if (document.approvalStatus !== 'APPROVED') {
        const lock = crypto.randomUUID();
        const claimed = await repo.claimDocumentApproval(document.id, sourceVersion.versionId, lock, now);
        if (!claimed) throw new AppError(409, 'VALIDATION_ERROR', 'The source PDF is already being approved. Refresh and retry.');
        try {
          const storage = getObjectStorage();
          const promoted = await storage.promoteToApproved({
            quarantineKey: sourceVersion.storageKey,
            collegeId: COLLEGE_ID,
            documentId: document.id,
            versionId: sourceVersion.versionId,
          });
          const finalized = await repo.finalizeDocumentApproval(document.id, sourceVersion.versionId, lock, {
            reviewedBy: req.user!.id,
            reviewedAt: now,
            promotedStorageKey: promoted.storageKey,
            secondScannedAt: null,
            scanEngine: 'NOT_PERFORMED',
          });
          if (!finalized) throw new AppError(409, 'VALIDATION_ERROR', 'The PDF was promoted but its approval record could not be finalized.');
        } catch (approvalError) {
          await repo.releaseDocumentApprovalClaim(document.id, sourceVersion.versionId, lock).catch(() => undefined);
          throw approvalError;
        }
      }

      // Activate the structured records first. RAG indexing follows publication so
      // an unpublished draft is never exposed through the college knowledge index.
      let indexingWarning: string | null = null;
      for (const id of newSubjectIds) {
        const updated = await repo.updateAcademicSubject(id, {
          publicationStatus: 'APPROVED',
          reviewedBy: req.user!.id,
          reviewedAt: now,
          updatedAt: now,
        });
        if (!updated) throw new AppError(503, 'SERVER_ERROR', 'A staged subject could not be activated.');
      }
      const publishedSemester = await repo.updateAcademicSemester(semesterId!, {
        name: draft.semesterName?.trim() || oldSemester?.name || `Semester ${version.semesterNumber}`,
        academicYear: draft.academicYear.trim(),
        syllabusScheme: draft.syllabusScheme.trim(),
        publicationStatus: 'APPROVED',
        currentSyllabusVersionId: version.id,
        verificationStatus: 'VERIFIED_OFFICIAL',
        sourceInfo: {
          sourceTitle: document.title,
          officialUrl: null,
          retrievalDate: now.slice(0, 10),
          syllabusScheme: draft.syllabusScheme.trim(),
          academicYear: draft.academicYear.trim(),
          notes: `Imported from ${sourceVersion.fileName}; syllabus version ${version.versionNumber}.`,
        },
        reviewedBy: req.user!.id,
        reviewedAt: now,
        updatedAt: now,
      });
      if (!publishedSemester) throw new AppError(503, 'SERVER_ERROR', 'The semester could not be activated.');

      previousPublishedVersions.push(...(await repo.listSyllabusVersions({
        courseId: version.courseId,
        semesterNumber: version.semesterNumber,
      })).filter((item) => item.status === 'PUBLISHED' && item.id !== version.id));
      const publishedVersion = await repo.updateSyllabusVersion(version.id, {
        status: 'PUBLISHED',
        publishedBy: req.user!.id,
        publishedAt: now,
        archivedAt: null,
      });
      if (!publishedVersion) throw new AppError(503, 'SERVER_ERROR', 'The syllabus version status could not be finalized.');
      for (const prior of previousPublishedVersions) {
        await repo.updateSyllabusVersion(prior.id, { status: 'ARCHIVED', archivedAt: now });
      }
      committed = true;
      const remainingPublishedVersions = await repo.listSyllabusVersions().catch(() => []);
      for (const prior of previousPublishedVersions) {
        const sourceStillUsed = remainingPublishedVersions.some((candidate) =>
          candidate.status === 'PUBLISHED' &&
          candidate.id !== prior.id &&
          candidate.documentId === prior.documentId &&
          candidate.documentVersionId === prior.documentVersionId,
        );
        const isReplacementSource = prior.documentId === document.id && prior.documentVersionId === sourceVersion.versionId;
        if (!sourceStillUsed && !isReplacementSource) {
          await repo.deactivateDocumentChunks({
            documentId: prior.documentId,
            versionId: prior.documentVersionId,
            state: 'RETIRED',
            updatedAt: now,
          }).catch(() => undefined);
        }
      }

      // The semester's current-version pointer is now switched. Keep old subject rows
      // as archived history; students query only the new version from this point on.
      for (const subject of oldSubjects) {
        if ((subject.syllabusVersionId ?? null) !== version.id && subject.publicationStatus !== 'ARCHIVED') {
          await repo.updateAcademicSubject(subject.id, { publicationStatus: 'ARCHIVED', updatedAt: now }).catch(() => undefined);
        }
      }
      try {
        await processApprovedDocument(document.id, sourceVersion.versionId);
      } catch (indexError) {
        indexingWarning = indexError instanceof Error ? indexError.message : String(indexError);
      }
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'SYLLABUS_SEMESTER_PUBLISHED',
        targetType: 'ACADEMIC',
        targetId: version.id,
        summary: `Published ${course.code} semester ${version.semesterNumber}, syllabus version ${version.versionNumber}.`,
        requestId: req.requestId,
      });
      sendSuccess(res, {
        version: publishedVersion,
        semester: publishedSemester,
        subjectCount: newSubjectIds.length,
        sourceDocumentId,
        sourceVersionId,
        indexingWarning,
      }, indexingWarning
        ? 'Semester published and original PDF approved. RAG indexing needs attention; page citations may not be available until indexing succeeds.'
        : 'Semester published, original PDF approved, and RAG indexing completed.');
    } catch (err) {
      if (!committed) {
        const rollbackAt = new Date().toISOString();
        for (const id of newSubjectIds) {
          await repo.updateAcademicSubject(id, { publicationStatus: 'PENDING', updatedAt: rollbackAt }).catch(() => undefined);
        }
        for (const subject of oldSubjects) {
          await repo.updateAcademicSubject(subject.id, {
            publicationStatus: subject.publicationStatus,
            reviewedBy: subject.reviewedBy,
            reviewedAt: subject.reviewedAt,
            updatedAt: rollbackAt,
          }).catch(() => undefined);
        }
        if (rollbackVersionId) {
          await repo.updateSyllabusVersion(rollbackVersionId, {
            status: 'PENDING_REVIEW',
            publishedBy: null,
            publishedAt: null,
            archivedAt: null,
          }).catch(() => undefined);
        }
        for (const prior of previousPublishedVersions) {
          await repo.updateSyllabusVersion(prior.id, {
            status: 'PUBLISHED',
            archivedAt: null,
          }).catch(() => undefined);
        }
        if (oldSemester && semesterId) {
          await repo.updateAcademicSemester(semesterId, {
            name: oldSemester.name,
            academicYear: oldSemester.academicYear,
            syllabusScheme: oldSemester.syllabusScheme,
            publicationStatus: oldSemester.publicationStatus,
            verificationStatus: oldSemester.verificationStatus,
            sourceInfo: oldSemester.sourceInfo,
            currentSyllabusVersionId: oldSemester.currentSyllabusVersionId ?? null,
            reviewedBy: oldSemester.reviewedBy,
            reviewedAt: oldSemester.reviewedAt,
            updatedAt: rollbackAt,
          }).catch(() => undefined);
        }
        if (createdSemesterId) {
          await repo.updateAcademicSemester(createdSemesterId, { publicationStatus: 'PENDING', updatedAt: rollbackAt }).catch(() => undefined);
        }
      }
      next(err);
    }
  },
);

documentsRouter.post(
  '/syllabus-versions/:versionId/reindex',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const version = (await repo.listSyllabusVersions()).find((item) => item.id === req.params.versionId);
      if (!version || version.collegeId !== COLLEGE_ID) {
        sendError(res, 404, 'NOT_FOUND', 'Syllabus version not found.');
        return;
      }
      if (version.status !== 'PUBLISHED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'Only a published syllabus version can be re-indexed.');
        return;
      }
      const document = await repo.findDocumentById(version.documentId);
      const sourceVersion = document?.versions.find((item) => item.versionId === version.documentVersionId);
      if (!document || document.approvalStatus !== 'APPROVED' || !sourceVersion || sourceVersion.approvalStatus !== 'APPROVED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'The published syllabus source PDF is not approved and available for indexing.');
        return;
      }
      const indexing = await processApprovedDocument(document.id, sourceVersion.versionId);
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'SYLLABUS_RAG_REINDEXED',
        targetType: 'ACADEMIC',
        targetId: version.id,
        summary: `Admin re-indexed the source PDF for published syllabus semester ${version.semesterNumber}.`,
        requestId: req.requestId,
      });
      sendSuccess(res, { indexing }, 'Published syllabus source PDF re-indexed successfully.');
    } catch (err) {
      next(err);
    }
  },
);

// Admin-only view of semester-wise syllabus version history.
documentsRouter.get(
  '/syllabus-versions',
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : undefined;
      const rawSemester = typeof req.query.semesterNumber === 'string' ? Number(req.query.semesterNumber) : undefined;
      if (rawSemester !== undefined && (!Number.isInteger(rawSemester) || rawSemester < 1 || rawSemester > 16)) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Semester number must be between 1 and 16.');
        return;
      }
      if (courseId) {
        const course = await getRepository().findAcademicCourseById(courseId);
        if (!course || course.collegeId !== COLLEGE_ID) {
          sendError(res, 404, 'NOT_FOUND', 'Course not found.');
          return;
        }
      }
      const versions = await getRepository().listSyllabusVersions({
        courseId,
        semesterNumber: rawSemester,
      });
      sendSuccess(res, { versions }, 'Syllabus version history retrieved.');
    } catch (err) {
      next(err);
    }
  },
);

// Private PDF delivery. Never return a public storage URL or storage key to clients.
documentsRouter.get(
  '/:id/file',
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const doc = await getRepository().findDocumentById(req.params.id);
      if (!doc) {
        sendError(res, 404, 'NOT_FOUND', 'Document file not found.');
        return;
      }

      const role = req.user!.role;
      const isOwner = doc.submittedBy === req.user!.id;
      const isApproved = doc.approvalStatus === 'APPROVED';
      const courseId = doc.courseId ?? '';
      const isCourseVisible =
        role === 'ADMIN' ||
        (role === 'STUDENT' &&
          typeof req.user!.registeredCourseId === 'string' &&
          [req.user!.registeredCourseId, 'ALL'].includes(courseId)) ||
        (role === 'TEACHER' &&
          [...(req.user!.assignedCourseIds ?? []), 'ALL'].includes(courseId));

      // Match the document directory's visibility rules. Students only receive approved
      // current versions; teachers may retrieve their own submissions for review.
      if (
        (role === 'STUDENT' && (!isApproved || !isCourseVisible)) ||
        (role === 'TEACHER' && !isOwner && (!isApproved || !isCourseVisible)) ||
        (role !== 'ADMIN' && role !== 'TEACHER' && role !== 'STUDENT')
      ) {
        sendError(res, 404, 'NOT_FOUND', 'Document file not found.');
        return;
      }

      if (role === 'STUDENT' && doc.documentType === 'Subject Material') {
        const [subject, semester, course] = await Promise.all([
          doc.subjectId ? getRepository().findAcademicSubjectById(doc.subjectId) : null,
          doc.semesterId ? getRepository().findAcademicSemesterById(doc.semesterId) : null,
          doc.courseId ? getRepository().findAcademicCourseById(doc.courseId) : null,
        ]);
        if (!subject || !semester || !course || course.status !== 'ACTIVE' ||
            subject.id !== doc.subjectId || subject.courseId !== doc.courseId ||
            subject.semesterId !== doc.semesterId || semester.courseId !== doc.courseId ||
            semester.publicationStatus !== 'APPROVED' || subject.publicationStatus !== 'APPROVED' ||
            (subject.syllabusVersionId ?? null) !== (semester.currentSyllabusVersionId ?? null)) {
          sendError(res, 404, 'NOT_FOUND', 'Document file not found.');
          return;
        }
      }

      const version = doc.versions.find((item) => item.versionId === doc.currentVersionId);
      if (
        doc.sourceType !== 'PDF' ||
        !version?.storageKey ||
        (role !== 'ADMIN' &&
          isApproved &&
          (version.approvalStatus !== 'APPROVED' || !version.isCurrentApproved)) ||
        (role === 'STUDENT' && !isApproved)
      ) {
        sendError(res, 404, 'NOT_FOUND', 'Document file not found.');
        return;
      }

      const storage = getObjectStorage();
      if (!storage.isConfigured()) {
        sendError(res, 503, 'SERVER_ERROR', 'Private document storage is unavailable.');
        return;
      }

      const safeFileName = (version.fileName || 'college-document.pdf')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 120);
      const fileStream = await storage.getObjectStream(version.storageKey);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      await pipeline(fileStream, res);
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err instanceof Error ? err : undefined);
        return;
      }
      next(err);
    }
  },
);

documentsRouter.get(
  '/:id',
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const doc = await getRepository().findDocumentById(req.params.id);
      if (!doc) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }
      if (req.user!.role !== 'ADMIN' && doc.submittedBy !== req.user!.id) {
        sendError(res, 403, 'FORBIDDEN', 'You can only view your own submitted documents.');
        return;
      }
      sendSuccess(res, { document: toPublicDocument(doc) }, 'Document retrieved');
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.post(
  '/manual',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      if (req.user!.role === 'TEACHER' && !(req.user!.assignedCourseIds ?? []).includes(String(req.body?.courseId ?? ''))) {
        sendError(res, 403, 'FORBIDDEN', 'You can submit course knowledge only for courses assigned by Admin.');
        return;
      }
      const parsed = createManualEntrySchema.parse(req.body);
      const now = new Date().toISOString();
      const docId = `doc-man-${crypto.randomUUID()}`;
      const versionId = `ver-man-${crypto.randomUUID()}`;

      const document = await getRepository().createDocument({
        id: docId,
        collegeId: COLLEGE_ID,
        title: parsed.title,
        description: parsed.description,
        documentType: parsed.category,
        courseId: parsed.courseId,
        sourceType: 'MANUAL',
        submittedBy: req.user!.id,
        approvalStatus: 'PENDING',
        processingState: 'PENDING_APPROVAL',
        currentVersionId: versionId,
        retiredAt: null,
        retiredBy: null,
        lastErrorCode: null,
        versions: [
          {
            versionId,
            versionNumber: 1,
            fileName: `${parsed.category.toLowerCase().replace(/\s+/g, '-')}-manual-entry.txt`,
            mimeType: 'text/plain',
            fileSizeBytes: Buffer.byteLength(parsed.description, 'utf8'),
            checksumSha256: null,
            storageKey: `manual-entry/${COLLEGE_ID}/${docId}/${versionId}`,
            submittedBy: req.user!.id,
            approvalStatus: 'PENDING',
            scanStatus: 'CLEAN',
            processingState: 'PENDING_APPROVAL',
            scanEngine: 'Manual Source Verification',
            scannedAt: now,
            secondScannedAt: null,
            embeddingModel: null,
            embeddingDimensions: null,
            pageCount: 1,
            chunkCount: null,
            lastErrorCode: null,
            retentionExpiresAt: null,
            reviewedBy: null,
            reviewedAt: null,
            rejectionReason: null,
            isCurrentApproved: false,
            category: parsed.category,
            sourceTitle: parsed.sourceTitle,
            sourceTypeRef: parsed.sourceTypeRef,
            sourceUrl: parsed.sourceUrl || null,
            pageOrSection: parsed.pageOrSection || null,
            verificationNotes: parsed.verificationNotes || null,
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'KNOWLEDGE_MANUAL_SUBMITTED',
        targetType: 'DOCUMENT',
        targetId: docId,
        summary: `Submitted manual knowledge entry for category "${parsed.category}" with source "${parsed.sourceTitle}"; pending Admin review.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        { document: toPublicDocument(document) },
        'Manual knowledge entry submitted for Admin approval.',
        201,
      );
    } catch (err) {
      next(err);
    }
  },
);

// Admin-only classification for legacy documents with missing/UNASSIGNED course scope.
documentsRouter.put(
  '/:id/course-scope',
  sensitiveActionLimiter,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const parsed = classifyLegacyDocumentSchema.parse(req.body);
      const repo = getRepository();
      const existing = await repo.findDocumentById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }
      if (existing.courseId && existing.courseId !== 'UNASSIGNED') {
        sendError(res, 409, 'VALIDATION_ERROR', 'Only documents without an assigned course can be classified here.');
        return;
      }
      if (parsed.courseId !== 'ALL') {
        const courses = await repo.listAcademicCourses({ status: 'ACTIVE' });
        if (!courses.some((course) => course.id === parsed.courseId)) {
          sendError(res, 400, 'VALIDATION_ERROR', 'Choose an active Academic Hub course or ALL.');
          return;
        }
      }
      const now = new Date().toISOString();
      const updated = await repo.updateDocumentCourseScope(existing.id, parsed.courseId, now);
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'Document not found.');
        return;
      }
      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: 'ADMIN',
        action: 'LEGACY_DOCUMENT_COURSE_CLASSIFIED',
        targetType: 'DOCUMENT',
        targetId: existing.id,
        summary: `Admin classified legacy document course scope as ${parsed.courseId}; existing chunks were updated to match.`,
        requestId: req.requestId,
      });
      sendSuccess(res, { document: toPublicDocument(updated) }, 'Legacy document course scope classified.');
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.put(
  '/:id/manual',
  sensitiveActionLimiter,
  requireRole('TEACHER', 'ADMIN'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const repo = getRepository();
      const existing = await repo.findDocumentById(req.params.id);
      if (!existing) {
        sendError(res, 404, 'NOT_FOUND', 'Knowledge entry not found.');
        return;
      }
      if (req.user!.role !== 'ADMIN' && existing.submittedBy !== req.user!.id) {
        sendError(res, 403, 'FORBIDDEN', 'You can only update your own manual submissions.');
        return;
      }

      const parsed = updateManualEntrySchema.parse(req.body);
      if (req.user!.role === 'TEACHER' && parsed.courseId !== undefined && !(req.user!.assignedCourseIds ?? []).includes(parsed.courseId)) {
        sendError(res, 403, 'FORBIDDEN', 'You can assign a submission only to courses assigned by Admin.');
        return;
      }
      const now = new Date().toISOString();
      const newVersionId = `ver-man-${crypto.randomUUID()}`;
      const latestVersionNum = existing.versions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
      const activeCategory = parsed.category ?? existing.documentType;
      const activeTitle = parsed.title ?? existing.title;
      const activeDescription = parsed.description ?? existing.description;

      const currentVer = existing.versions.find((v) => v.versionId === existing.currentVersionId);

      const newVersion = {
        versionId: newVersionId,
        versionNumber: latestVersionNum + 1,
        fileName: `${activeCategory.toLowerCase().replace(/\s+/g, '-')}-manual-entry.txt`,
        mimeType: 'text/plain',
        fileSizeBytes: Buffer.byteLength(activeDescription, 'utf8'),
        checksumSha256: null,
        storageKey: `manual-entry/${COLLEGE_ID}/${existing.id}/${newVersionId}`,
        submittedBy: req.user!.id,
        approvalStatus: 'PENDING' as const,
        scanStatus: 'CLEAN' as const,
        processingState: 'PENDING_APPROVAL' as const,
        scanEngine: 'Manual Source Verification',
        scannedAt: now,
        secondScannedAt: null,
        embeddingModel: null,
        embeddingDimensions: null,
        pageCount: 1,
        chunkCount: null,
        lastErrorCode: null,
        retentionExpiresAt: null,
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
        isCurrentApproved: false,
        category: activeCategory as any,
        sourceTitle: parsed.sourceTitle ?? currentVer?.sourceTitle ?? '',
        sourceTypeRef: parsed.sourceTypeRef ?? currentVer?.sourceTypeRef ?? '',
        sourceUrl: parsed.sourceUrl !== undefined ? (parsed.sourceUrl || null) : currentVer?.sourceUrl,
        pageOrSection: parsed.pageOrSection !== undefined ? (parsed.pageOrSection || null) : currentVer?.pageOrSection,
        verificationNotes: parsed.verificationNotes !== undefined ? (parsed.verificationNotes || null) : currentVer?.verificationNotes,
        createdAt: now,
      };

      const updated = await repo.restoreDocumentVersion(existing.id, newVersion, now);
      if (!updated) {
        sendError(res, 404, 'NOT_FOUND', 'Failed to update knowledge entry.');
        return;
      }

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'KNOWLEDGE_MANUAL_UPDATED',
        targetType: 'DOCUMENT',
        targetId: existing.id,
        summary: `Created version #${newVersion.versionNumber} for manual knowledge entry; pending Admin review while prior approved version remains active.`,
        requestId: req.requestId,
      });

      sendSuccess(
        res,
        { document: toPublicDocument(updated) },
        'Manual knowledge entry updated and submitted as a new pending version.',
      );
    } catch (err) {
      next(err);
    }
  },
);
