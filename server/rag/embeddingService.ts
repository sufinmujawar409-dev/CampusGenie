import { getGeminiClient } from '../ai/geminiClient';
import { env } from '../config/env';
import { AppError } from '../utils/apiResponse';
import { EmbeddingBatchResult, EmbeddingService } from './contracts';

export class GeminiEmbeddingService implements EmbeddingService {
  readonly model = env.rag.embeddingModel;
  readonly proposedDimensions = env.rag.embeddingDimensions;
  verifiedDimensions: number | null = env.rag.embeddingDimensions;

  isConfigured(): boolean {
    return Boolean(env.geminiApiKeyConfigured);
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingBatchResult> {
    if (texts.length === 0) {
      return { model: this.model, dimensions: this.proposedDimensions, vectors: [] };
    }

    const ai = getGeminiClient();
    try {
      // Process in batches of 16 using structured Content objects so gemini-embedding-2
      // returns exactly one 768-d embedding vector per input text (string[] merges them).
      const batchSize = 16;
      const allVectors: number[][] = [];

      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize);
        const contents = batch.map((text) => ({
          role: 'user' as const,
          parts: [{ text: text.trim() || ' ' }],
        }));

        const res = await ai.models.embedContent({
          model: this.model,
          contents,
          config: {
            outputDimensionality: this.proposedDimensions,
          },
        });

        if (!res || !Array.isArray(res.embeddings) || res.embeddings.length !== batch.length) {
          throw new AppError(
            502,
            'AI_UNAVAILABLE',
            `Gemini embedding service returned ${res?.embeddings?.length ?? 0} vectors for ${batch.length} texts.`,
          );
        }

        for (const emb of res.embeddings) {
          const values = (emb as { values?: number[] }).values;
          if (
            !Array.isArray(values) ||
            values.length !== this.proposedDimensions ||
            values.some((v) => typeof v !== 'number' || !Number.isFinite(v))
          ) {
            throw new AppError(
              502,
              'AI_UNAVAILABLE',
              'Invalid embedding vector format or dimensions returned by Gemini.',
            );
          }
          allVectors.push(values);
        }
      }

      const dimensions = allVectors[0]?.length ?? this.proposedDimensions;
      this.verifiedDimensions = dimensions;

      return {
        model: this.model,
        dimensions,
        vectors: allVectors,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        502,
        'AI_UNAVAILABLE',
        `Failed to generate embeddings via Gemini: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async embedQuery(
    query: string,
  ): Promise<{ model: string; dimensions: number; vector: number[] }> {
    const trimmed = query.trim();
    if (!trimmed) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Query text is required for embedding lookup.');
    }
    const res = await this.embedDocuments([trimmed]);
    const vector = res.vectors[0];
    if (!vector || vector.length !== res.dimensions) {
      throw new AppError(502, 'AI_UNAVAILABLE', 'Failed to embed search query.');
    }
    return {
      model: res.model,
      dimensions: res.dimensions,
      vector,
    };
  }
}

export const embeddingService = new GeminiEmbeddingService();
