import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import { AppError } from '../utils/apiResponse';
import { ALLOWED_GENERATION_MODELS } from '../utils/validation';

let cachedClient: GoogleGenAI | null = null;

export function isAiConfigured(): boolean {
  return env.geminiApiKeyConfigured;
}

export function getGeminiClient(): GoogleGenAI {
  if (!env.geminiApiKeyConfigured) {
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'Gemini AI is not configured. Please check GEMINI_API_KEY in Settings > Secrets.',
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: env.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

/**
 * Ensures only allow-listed free-tier compatible generation models are invoked.
 * Falls back to the approved default (gemini-helium) when config holds an old placeholder.
 */
export function resolveGenerationModel(configured?: string | null): string {
  const candidate = (configured ?? '').trim();
  if (candidate && ALLOWED_GENERATION_MODELS.has(candidate)) {
    return candidate;
  }
  return env.defaultAiModel;
}
