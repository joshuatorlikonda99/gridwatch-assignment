import type { NextFunction, Response } from 'express';
import { randomUUID } from 'crypto';
import type { RequestWithUser } from '../types';
import { logger } from '../utils/logger';
import { observeTiming } from '../services/metrics';

export function requestContext(req: RequestWithUser, res: Response, next: NextFunction) {
  const start = Date.now();
  req.requestId = randomUUID();

  res.setHeader('x-request-id', req.requestId);

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    observeTiming(`http_${req.method}_${req.path}`, durationMs);

    logger.info('http_request_completed', {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs,
      userId: req.user?.id || null
    });
  });

  next();
}