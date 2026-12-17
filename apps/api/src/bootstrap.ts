import { CairoTimeInterceptor } from './common/time';
import {
  static as serveStatic,
  NextFunction,
  Request,
  Response,
} from 'express';
import { resolve } from 'node:path';
import { ValidationError } from 'class-validator';
import { ApiError } from './common/http/api-error';
import { ApiExceptionFilter } from './common/http/api-exception.filter';
import { registerAccountDeletionPage } from './public-pages/account-deletion.page';
import { registerLegalPages } from './public-pages/legal.page';
import { POLICY_SLUG_PATTERN } from './modules/policies/policies.dto';
import { PoliciesService } from './modules/policies/policies.service';
import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';

const MANAGED_IMAGE_PATH_PATTERN =
  /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;

export function configureApplication(
  app: INestApplication,
  allowedOrigins: string[],
  trustProxy = false,
  imageStoragePath?: string,
): void {
  app.setGlobalPrefix('api/v1');
  app.useGlobalInterceptors(new CairoTimeInterceptor());
  if (imageStoragePath) {
    app.use(
      '/images',
      (req: Request, res: Response, next: NextFunction) => {
        if (
          (req.method !== 'GET' && req.method !== 'HEAD') ||
          !MANAGED_IMAGE_PATH_PATTERN.test(req.path)
        ) {
          res.status(404).json({
            success: false,
            message: 'Record or route not found.',
            error: { code: 'NOT_FOUND' },
          });
          return;
        }
        next();
      },
      serveStatic(resolve(imageStoragePath), {
        dotfiles: 'deny',
        index: false,
        redirect: false,
        immutable: true,
        maxAge: '1y',
        setHeaders: (res) => {
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; sandbox",
          );
        },
      }),
    );
  }
  const express = app.getHttpAdapter().getInstance();
  express.disable('x-powered-by');
  express.set('trust proxy', trustProxy ? 1 : false);
  registerAccountDeletionPage(express);
  try {
    const policiesService = app.get(PoliciesService, { strict: false });
    if (policiesService) {
      registerLegalPages(express, policiesService);
    }
  } catch {
    // Minimal unit-test Nest apps without PoliciesModule skip public legal pages.
  }
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalPipes(
    {
      transform(value: unknown, metadata: { type: string; data?: string }) {
        if (metadata.type !== 'param') return value;
        if (metadata.data === 'slug') {
          if (
            typeof value !== 'string' ||
            value.length < 2 ||
            value.length > 80 ||
            !POLICY_SLUG_PATTERN.test(value)
          ) {
            throw new ApiError(
              422,
              'VALIDATION_ERROR',
              'Enter a valid policy slug.',
            );
          }
          return value;
        }
        if (
          typeof value !== 'string' ||
          !/^[1-9]\d{0,18}$/.test(value) ||
          BigInt(value) > 9223372036854775807n
        )
          throw new ApiError(
            422,
            'VALIDATION_ERROR',
            'Enter a valid positive record ID.',
          );
        return value;
      },
    },
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      validationError: { target: false, value: false },
      exceptionFactory: (errors: ValidationError[]) => {
        const fields: Record<string, string[]> = {};
        const visit = (items: ValidationError[], prefix = '') => {
          for (const item of items) {
            const key = prefix + item.property;
            if (item.constraints) {
              fields[key] = Object.entries(item.constraints).map(
                ([constraint, message]) =>
                  constraint === 'whitelistValidation'
                    ? 'This field is not allowed.'
                    : message,
              );
            }
            if (item.children?.length) visit(item.children, key + '.');
          }
        };
        visit(errors);
        return new ApiError(
          422,
          'VALIDATION_ERROR',
          'Please check the input.',
          fields,
        );
      },
    }),
  );
  app.enableCors({ origin: allowedOrigins.length ? allowedOrigins : false });
  app.enableShutdownHooks();
}
