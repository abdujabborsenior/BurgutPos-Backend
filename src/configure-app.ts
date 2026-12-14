import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { json, type RequestHandler } from 'express';
import helmet from 'helmet';
import { mkdirSync } from 'node:fs';
import { langMiddleware } from './common/i18n/t';
import { requestKeyMiddleware } from './common/request-context';
import { validationExceptionFactory } from './common/utils/validation';
import type { AppConfig, SyncConfig } from './config/configuration';
import { OfflineWritesMiddleware } from './modules/sync/device/offline-writes.middleware';

/** Everything between the socket and the controllers (shared with the tests). */
export function configureApp(app: NestExpressApplication): void {
  const configuration = app.get(ConfigService);
  const config = configuration.getOrThrow<AppConfig>('app');

  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.setGlobalPrefix('api');
  app.use(
    helmet({
      // Uploaded images are served to the SPA, possibly from another origin in dev.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  // Errors and exported files follow the interface language (X-Lang).
  app.use(langMiddleware);
  app.use(requestKeyMiddleware);
  // A day of offline work comes in parts larger than an ordinary request.
  // Wrapped: Nest leaves out its own parser when it finds one by its name.
  const parseParts = json({ limit: '8mb' });
  const largeBody: RequestHandler = (request, response, next) =>
    void parseParts(request, response, next);
  app.use(['/api/sync/feed', '/api/sync/island'], largeBody);
  if (configuration.getOrThrow<SyncConfig>('sync').role === 'device')
    app.use(app.get(OfflineWritesMiddleware).use);
  app.enableCors({
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    credentials: true,
  });

  mkdirSync(config.uploadDir, { recursive: true });
  app.useStaticAssets(config.uploadDir, {
    prefix: '/uploads',
    maxAge: '30d',
    immutable: true,
    index: false,
    dotfiles: 'deny',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.enableShutdownHooks();
}
