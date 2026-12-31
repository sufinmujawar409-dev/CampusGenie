/**
 * CONFIGURATION ARTIFACT ONLY — DO NOT AUTO-EXECUTE IN STAGE 7A.
 *
 * MongoDB Atlas Vector Search index definition for `documentChunks`.
 *
 * Before creating this index in Atlas (Stage 7B/7C):
 * 1. Verify the actual output vector length returned by `gemini-embedding-2`
 *    (768 is proposed pending live compatibility verification).
 * 2. Confirm the Atlas cluster tier supports Vector Search.
 * 3. Create the index once via Atlas UI or an explicitly approved migration script.
 */
export const DOCUMENT_CHUNKS_COLLECTION = 'documentChunks' as const;
export const DOCUMENT_CHUNKS_VECTOR_INDEX_NAME = 'vector_index_document_chunks' as const;

export interface VectorIndexFieldSpec {
  type: 'vector' | 'filter';
  path: string;
  numDimensions?: number;
  similarity?: 'cosine' | 'dotProduct' | 'euclidean';
}

export interface AtlasVectorIndexDefinition {
  collection: typeof DOCUMENT_CHUNKS_COLLECTION;
  name: typeof DOCUMENT_CHUNKS_VECTOR_INDEX_NAME;
  type: 'vectorSearch';
  dimensionsVerified: boolean;
  embeddingModel: 'gemini-embedding-2';
  definition: {
    fields: VectorIndexFieldSpec[];
  };
}

export function buildDocumentChunksVectorIndexDefinition(
  proposedDimensions = 768,
  dimensionsVerified = false,
): AtlasVectorIndexDefinition {
  return {
    collection: DOCUMENT_CHUNKS_COLLECTION,
    name: DOCUMENT_CHUNKS_VECTOR_INDEX_NAME,
    type: 'vectorSearch',
    dimensionsVerified,
    embeddingModel: 'gemini-embedding-2',
    definition: {
      fields: [
        {
          type: 'vector',
          path: 'embedding',
          numDimensions: proposedDimensions,
          similarity: 'cosine',
        },
        {
          type: 'filter',
          path: 'collegeId',
        },
        {
          type: 'filter',
          path: 'isCurrentApproved',
        },
        {
          type: 'filter',
          path: 'indexingState',
        },
        {
          type: 'filter',
          path: 'documentType',
        },
        {
          type: 'filter',
          path: 'courseId',
        },
        {
          type: 'filter',
          path: 'sourceType',
        },
      ],
    },
  };
}
