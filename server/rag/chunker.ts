import crypto from 'crypto';
import { env } from '../config/env';
import { COLLEGE_ID, DocumentChunkEntity, DocumentEntity } from '../types/domain';
import { ChunkingOptions, ChunkingService, ExtractedPdfPage, TextChunkDraft } from './contracts';

function normalizeChunkText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class StandardChunkingService implements ChunkingService {
  chunkPages(pages: ExtractedPdfPage[], options?: Partial<ChunkingOptions>): TextChunkDraft[] {
    const targetSize = options?.chunkSizeChars ?? env.rag.chunkSizeChars;
    const overlap = Math.min(
      options?.chunkOverlapChars ?? env.rag.chunkOverlapChars,
      Math.floor(targetSize / 2),
    );
    const drafts: TextChunkDraft[] = [];
    let chunkIndex = 0;

    for (const page of pages) {
      const text = normalizeChunkText(page.text || '');
      if (!text) continue;

      if (text.length <= targetSize) {
        drafts.push({
          chunkIndex: chunkIndex++,
          pageNumber: page.pageNumber,
          sectionTitle: page.detectedHeading,
          text,
        });
        continue;
      }

      // Sliding overlapping chunks respecting natural sentence/paragraph boundaries
      let cursor = 0;
      while (cursor < text.length) {
        let end = Math.min(cursor + targetSize, text.length);

        if (end < text.length) {
          const slice = text.slice(cursor, end);
          const breakIdx = Math.max(
            slice.lastIndexOf('\n\n'),
            slice.lastIndexOf('. '),
            slice.lastIndexOf('.\n'),
            slice.lastIndexOf('!\n'),
            slice.lastIndexOf('?\n'),
            slice.lastIndexOf('; '),
          );
          if (breakIdx > targetSize * 0.5) {
            end = cursor + breakIdx + 1;
          }
        }

        const chunkText = text.slice(cursor, end).trim();
        if (chunkText.length > 0) {
          drafts.push({
            chunkIndex: chunkIndex++,
            pageNumber: page.pageNumber,
            sectionTitle: page.detectedHeading,
            text: chunkText,
          });
        }

        if (end >= text.length) break;
        const nextCursor = end - overlap;
        cursor = nextCursor > cursor ? nextCursor : end;
      }
    }

    return drafts;
  }

  chunkManualEntry(
    params: {
      documentId: string;
      versionId: string;
      versionNumber: number;
      title: string;
      description: string;
      documentType: string;
      sourceTitle?: string | null;
      sourceTypeRef?: string | null;
      sourceUrl?: string | null;
      pageOrSection?: string | null;
      verificationNotes?: string | null;
    },
    options?: Partial<ChunkingOptions>,
  ): TextChunkDraft[] {
    const headerLines = [
      `Title: ${params.title.trim()}`,
      `Category: ${params.documentType.trim()}`,
      `Source: ${(params.sourceTitle || 'Official Record').trim()} (${(params.sourceTypeRef || 'Manual Entry').trim()})`,
    ];
    if (params.pageOrSection?.trim()) {
      headerLines.push(`Section/Page: ${params.pageOrSection.trim()}`);
    }
    if (params.sourceUrl?.trim()) {
      headerLines.push(`Reference URL: ${params.sourceUrl.trim()}`);
    }
    if (params.verificationNotes?.trim()) {
      headerLines.push(`Verification Notes: ${params.verificationNotes.trim()}`);
    }

    const body = normalizeChunkText(params.description || '');
    const content = `${headerLines.join('\n')}\n\n${body}`.trim();

    return this.chunkPages(
      [
        {
          pageNumber: 1,
          text: content,
          detectedHeading: params.pageOrSection?.trim() || params.title.trim(),
        },
      ],
      options,
    );
  }

  toEntities(params: {
    documentId: string;
    versionId: string;
    versionNumber: number;
    documentTitle: string;
    documentType: DocumentEntity['documentType'];
    courseId?: string | null;
    sourceType: 'PDF' | 'MANUAL';
    drafts: TextChunkDraft[];
  }): DocumentChunkEntity[] {
    const now = new Date().toISOString();
    return params.drafts.map((draft) => ({
      id: `chk-${crypto.randomUUID()}`,
      collegeId: COLLEGE_ID,
      documentId: params.documentId,
      versionId: params.versionId,
      versionNumber: params.versionNumber,
      documentTitle: params.documentTitle,
      documentType: params.documentType,
      courseId: params.courseId || 'UNASSIGNED',
      sourceType: params.sourceType,
      pageNumber: draft.pageNumber,
      sectionTitle: draft.sectionTitle,
      chunkIndex: draft.chunkIndex,
      text: draft.text,
      embedding: [],
      embeddingModel: env.rag.embeddingModel,
      embeddingDimensions: env.rag.embeddingDimensions,
      isCurrentApproved: false,
      indexingState: 'PENDING_ACTIVATE',
      createdAt: now,
      updatedAt: now,
    }));
  }
}

export const chunker = new StandardChunkingService();
