import cors from 'cors';
import express, { Request, Response } from 'express';
import fs from 'fs';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import { env } from './server/config/env';
import { requireStorageAvailable } from './server/middleware/auth';
import { attachRequestId, blockUnsafeKeys, errorHandler } from './server/middleware/errorHandler';
import { apiRateLimiter } from './server/middleware/rateLimit';
import { initializeStorage, shutdownStorage } from './server/repositories';
import { academicsRouter } from './server/routes/academics.routes';
import { adminRouter } from './server/routes/admin.routes';
import { authRouter } from './server/routes/auth.routes';
import { chatRouter, conversationsRouter } from './server/routes/conversations.routes';
import { documentsRouter, knowledgeRouter } from './server/routes/documents.routes';
import { emailRouter } from './server/routes/email.routes';
import { eventsRouter } from './server/routes/events.routes';
import { healthRouter } from './server/routes/health.routes';
import { notesRouter } from './server/routes/notes.routes';
import { researchRouter } from './server/routes/research.routes';
import { startWeeklyResearchScheduler, stopWeeklyResearchScheduler } from './server/research/weeklyScheduler';
import { studyPlansRouter } from './server/routes/studyPlans.routes';
import { usersRouter } from './server/routes/users.routes';
import { AppError, sendError } from './server/utils/apiResponse';
import { evaluateCorsOrigin } from './server/utils/origin';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(attachRequestId);

  // Preview iframe compatible Helmet configuration.
  // Production deployments behind a dedicated host should enable a strict CSP.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    }),
  );

  app.use(
    cors((req: Request, callback) => {
      const decision = evaluateCorsOrigin(req, {
        allowedOrigins: env.corsAllowedOrigins,
        serverPort: env.port,
        isProduction: env.isProduction,
      });
      if (!decision.allowed) {
        callback(new AppError(403, 'FORBIDDEN', 'Origin is not allowed by CORS policy.'));
        return;
      }
      callback(null, {
        origin: decision.echoOrigin ?? false,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: [
          'Content-Type',
          'Authorization',
          'X-Requested-With',
          'X-Doc-Title',
          'X-Doc-Description',
          'X-Doc-Type',
          'X-Doc-File-Name',
        ],
      });
    }),
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(blockUnsafeKeys);

  // Rate limit and mount versioned API routes
  const apiV1 = express.Router();
  apiV1.use(apiRateLimiter);

  // Health endpoint always executes so callers can inspect real database status
  apiV1.use('/health', healthRouter);

  // Fail closed with HTTP 503 if STORAGE_MODE=mongo and Atlas is unavailable
  apiV1.use(requireStorageAvailable);

  apiV1.use('/auth', authRouter);
  apiV1.use('/email', emailRouter);
  apiV1.use('/users', usersRouter);
  apiV1.use('/chat', chatRouter);
  apiV1.use('/conversations', conversationsRouter);
  apiV1.use('/study-plans', studyPlansRouter);
  apiV1.use('/notes', notesRouter);
  apiV1.use('/events', eventsRouter);
  apiV1.use('/knowledge', knowledgeRouter);
  apiV1.use('/documents', documentsRouter);
  apiV1.use('/academics', academicsRouter);
  apiV1.use('/admin/research', researchRouter);
  apiV1.use('/admin', adminRouter);

  apiV1.all('*', (_req: Request, res: Response) => {
    sendError(res, 404, 'NOT_FOUND', 'API endpoint not found.');
  });

  app.use('/api/v1', apiV1);

  // Reject any legacy unversioned /api/* calls cleanly with JSON 404
  app.all('/api/*', (_req: Request, res: Response) => {
    sendError(res, 404, 'NOT_FOUND', 'API endpoint not found. Use /api/v1/.');
  });

  app.use(errorHandler);

  return app;
}

async function startServer() {
  const storageInitPromise = initializeStorage();
  const app = createApp();

  if (!env.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api')) {
          sendError(res, 404, 'NOT_FOUND', 'API endpoint not found.');
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      console.warn(
        '[CampusGenie] Production dist directory not found; serving API endpoints only until npm run build completes.',
      );
    }
  }

  app.use(errorHandler);

  const server = app.listen(env.port, '0.0.0.0', () => {
    console.log(
      `[CampusGenie] Server listening on http://0.0.0.0:${env.port} (mode=${env.isProduction ? 'production' : 'development'}, storageMode=${env.storageMode}, objectStorageProvider=${env.objectStorageProvider}, aiConfigured=${env.geminiApiKeyConfigured}, aiModel=${env.defaultAiModel})`,
    );
    if (!env.jwtSecretFromEnv) {
      console.warn(
        '[CampusGenie] JWT_SECRET not set in environment; using ephemeral per-process CSPRNG signing key. Set JWT_SECRET (>= 16 chars) in Secrets for persistent sessions across restarts.',
      );
    }
    if (env.localObjectStorageIgnoredInProduction) {
      console.warn(
        '[CampusGenie] OBJECT_STORAGE_PROVIDER="local" is disabled in production; using fail-closed "gcs" provider.',
      );
    }
  });

  server.on('error', (err) => {
    console.error(
      '[CampusGenie] HTTP server failed to bind:',
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  });

  void storageInitPromise
    .then((storageInit) => {
      if (env.storageMode === 'mongo') {
        if (storageInit.connected) {
          console.log('[CampusGenie] MongoDB Atlas connected and indexes ensured.');
        } else {
          console.error(
            `[CampusGenie] MongoDB Atlas unavailable (category=${storageInit.errorCategory ?? 'DATABASE_UNAVAILABLE'}). Protected API routes will return HTTP 503; no fallback to memory.`,
          );
        }
      }
      if (storageInit.connected) {
        startWeeklyResearchScheduler();
      }
    })
    .catch((err) => {
      console.error(
        '[CampusGenie] Unexpected storage initialization failure:',
        err instanceof Error ? err.message : String(err),
      );
    });

  const gracefulShutdown = async () => {
    stopWeeklyResearchScheduler();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await shutdownStorage();
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void gracefulShutdown();
  });
  process.once('SIGTERM', () => {
    void gracefulShutdown();
  });
}

function isExecutedAsMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(__filename);
  }
}

if (isExecutedAsMainModule()) {
  startServer().catch((err) => {
    console.error('[CampusGenie] Failed to start server:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
