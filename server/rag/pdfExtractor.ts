import { PDFParse } from 'pdf-parse';
import { AppError } from '../utils/apiResponse';
import { DocumentExtractor, ExtractedPdfPage, ExtractedPdfResult } from './contracts';

function normalizePageText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function detectSectionHeading(text: string): string | null {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return null;
  const first = lines[0];
  if (first.length <= 100 && !first.endsWith('.') && /[A-Za-z0-9]/.test(first)) {
    return first;
  }
  return null;
}

export class PdfParseExtractor implements DocumentExtractor {
  async extractTextPages(buffer: Buffer): Promise<ExtractedPdfResult> {
    if (!buffer || buffer.length === 0) {
      throw new AppError(422, 'FILE_NOT_ALLOWED', 'The uploaded PDF file is empty.');
    }

    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const rawPages = Array.isArray(result?.pages) ? result.pages : [];
      const pageCount = Math.max(result?.total || 0, rawPages.length, 1);

      const pages: ExtractedPdfPage[] = [];
      let totalChars = 0;
      let totalAlphaNum = 0;

      for (const page of rawPages) {
        const cleanedText = normalizePageText(page.text || '');
        if (!cleanedText) continue;
        totalChars += cleanedText.length;
        totalAlphaNum += (cleanedText.match(/[A-Za-z0-9\u0900-\u097F\u0C80-\u0CFF]/g) || []).length;

        pages.push({
          pageNumber: page.num,
          text: cleanedText,
          detectedHeading: detectSectionHeading(cleanedText),
        });
      }

      // Fallback only if library returned concatenated text with empty pages array
      if (pages.length === 0 && rawPages.length === 0 && typeof result?.text === 'string') {
        const cleanedText = normalizePageText(result.text);
        if (cleanedText) {
          totalChars = cleanedText.length;
          totalAlphaNum = (cleanedText.match(/[A-Za-z0-9\u0900-\u097F\u0C80-\u0CFF]/g) || []).length;
          pages.push({
            pageNumber: 1,
            text: cleanedText,
            detectedHeading: detectSectionHeading(cleanedText),
          });
        }
      }

      const avgAlphaPerPage = pageCount > 0 ? totalAlphaNum / pageCount : 0;
      if (
        pages.length === 0 ||
        totalChars < 20 ||
        totalAlphaNum < 15 ||
        (totalAlphaNum < 40 && avgAlphaPerPage < 10)
      ) {
        throw new AppError(
          422,
          'FILE_NOT_ALLOWED',
          'The uploaded PDF contains little or no extractable text. Scanned or image-only PDFs require OCR, which is not supported.',
        );
      }

      pages.sort((a, b) => a.pageNumber - b.pageNumber);

      return {
        pageCount,
        pages,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        422,
        'FILE_NOT_ALLOWED',
        'Failed to extract text from PDF document. Ensure the file is a valid, non-password-protected text PDF.',
      );
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
}

export const pdfExtractor = new PdfParseExtractor();
