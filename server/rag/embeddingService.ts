import { createHash } from 'node:crypto';
import { getGeminiClient } from '../ai/geminiClient';
import { env } from '../config/env';
import { AppError } from '../utils/apiResponse';
import { EmbeddingBatchResult, EmbeddingService } from './contracts';

export class GeminiEmbeddingService implements EmbeddingService {
  readonly model = env.rag.embeddingModel;
  readonly proposedDimensions = env.rag.embeddingDimensions;
  verifiedDimensions: number | null = env.rag.embeddingDimensions;

  // Short-lived, process-local query embedding cache. The query itself is never
  // retained as a cache key; only a one-way digest and its vector are kept.
  private readonly queryCache = new Map<string, { vector: number[]; expiresAt: number }>();
  private readonly pendingQueries = new Map<string, Promise<{ model: string; dimensions: number; vector: number[] }>>();
  private readonly queryCacheTtlMs = 5 * 60 * 1000;
  private readonly queryCacheMaxEntries = 256;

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

        // Gemini embedding requests can be throttled or briefly unavailable.
        // Retry only transient provider/network failures; invalid requests and
        // dimension mismatches still fail immediately.
        let res: Awaited<ReturnType<typeof ai.models.embedContent>> | undefined;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            res = await ai.models.embedContent({
              model: this.model,
              contents,
              config: {
                outputDimensionality: this.proposedDimensions,
              },
            });
            break;
          } catch (error) {
            const candidate = error as {
              status?: unknown;
              code?: unknown;
              cause?: { code?: unknown } | null;
            };
            const status = Number(candidate?.status);
            const code = String(candidate?.code ?? candidate?.cause?.code ?? '').toUpperCase();
            const retryableStatus = status === 408 || status === 429 || (status >= 500 && status <= 599);
            const retryableNetwork = [
              'ECONNRESET',
              'ETIMEDOUT',
              'EAI_AGAIN',
              'ECONNREFUSED',
              'UND_ERR_CONNECT_TIMEOUT',
              'UND_ERR_SOCKET',
            ].includes(code);
            if ((!retryableStatus && !retryableNetwork) || attempt === 2) {
              throw error;
            }
            const delayMs = attempt === 0 ? 500 : 1200;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
        if (!res) {
          throw new AppError(502, 'AI_UNAVAILABLE', 'Gemini embedding service did not return a response.');
        }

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
    const normalizedQuery = trimmed.replace(/\s+/g, ' ');
    const cacheKey = createHash('sha256')
      .update(`${this.model}: ${this.proposedDimensions}: ${normalizedQuery}`)
      .digest('hex');
    const now = Date.now();
    const cached = this.queryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      // Refresh insertion order for LRU eviction and avoid sharing mutable arrays.
      this.queryCache.delete(cacheKey);
      this.queryCache.set(cacheKey, cached);
      return {
        model: this.model,
        dimensions: cached.vector.length,
        vector: [...cached.vector],
      };
    }
    if (cached) this.queryCache.delete(cacheKey);

    const pending = this.pendingQueries.get(cacheKey);
    if (pending) {
      const result = await pending;
      return { ...result, vector: [...result.vector] };
    }

    const request = (async () => {
      const res = await this.embedDocuments([normalizedQuery]);
      const vector = res.vectors[0];
      if (!vector || vector.length !== res.dimensions) {
        throw new AppError(502, 'AI_UNAVAILABLE', 'Failed to embed search query.');
      }

      // Bound memory and keep entries short-lived; cache only successful vectors.
      while (this.queryCache.size >= this.queryCacheMaxEntries) {
        const oldestKey = this.queryCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.queryCache.delete(oldestKey);
      }
      this.queryCache.set(cacheKey, {
        vector: [...vector],
        expiresAt: Date.now() + this.queryCacheTtlMs,
      });
      return { model: res.model, dimensions: res.dimensions, vector };
    })();
    this.pendingQueries.set(cacheKey, request);
    try {
      const result = await request;
      return { ...result, vector: [...result.vector] };
    } finally {
      this.pendingQueries.delete(cacheKey);
    }
  }
}

export const embeddingService = new GeminiEmbeddingService();
