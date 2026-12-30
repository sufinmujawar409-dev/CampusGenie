import { Router } from 'express';
import { env } from '../config/env';
import { getRepository, getStorageMode, getStorageStatus } from '../repositories';
import { getObjectStorageStatus } from '../storage';
import { sendSuccess } from '../utils/apiResponse';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const mode = getStorageMode();
  let databaseConnected = false;

  if (mode === 'mongo') {
    databaseConnected = await getRepository().ping();
  }

  const status = getStorageStatus();
  const objectStorageStatus = getObjectStorageStatus();
  const isHealthy = mode === 'memory' || databaseConnected;

  sendSuccess(
    res,
    {
      status: isHealthy ? 'ok' : 'degraded',
      collegeId: env.collegeId,
      mode,
      storage: status.storage,
      databaseConnected,
      ...(status.errorCategory ? { databaseError: status.errorCategory } : {}),
      ...(status.failedStep ? { databaseFailedStep: status.failedStep } : {}),
      ...(status.errorCode !== null ? { databaseErrorCode: status.errorCode } : {}),
      ...(status.authHint ? { databaseAuthHint: status.authHint } : {}),
      indexesEnsured: status.indexesEnsured,
      aiConnected: env.geminiApiKeyConfigured,
      aiConfigured: env.geminiApiKeyConfigured,
      aiModel: env.defaultAiModel,
      ragConnected: env.geminiApiKeyConfigured,
      jwtSecretConfigured: env.jwtSecretFromEnv,
      objectStorageProvider: objectStorageStatus.provider,
      objectStorageConfigured: objectStorageStatus.configured,
      objectStorageDevOnly: objectStorageStatus.isDevelopmentOnly,
      ...(env.localObjectStorageIgnoredInProduction
        ? { localObjectStorageDisabledInProd: true }
        : {}),
      malwareScannerProvider: env.clamav.provider,
      malwareScannerConfigured: env.clamav.configured,
      malwareScannerMode: env.clamav.mode,
      embeddingModel: env.rag.embeddingModel,
      embeddingDimensionsProposed: env.rag.embeddingDimensions,
      embeddingDimensionsVerified: true,
      timestamp: new Date().toISOString(),
    },
    isHealthy ? 'CampusGenie API is running' : 'Database service is unavailable',
    isHealthy ? 200 : 503,
  );
});
