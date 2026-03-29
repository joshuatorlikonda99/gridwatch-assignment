import { Router } from 'express';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { pool } from '../db/pool';
import { incrementMetric, observeTiming } from '../services/metrics';
import { logger } from '../utils/logger';
import type { RequestWithUser } from '../types';

const router = Router();

const readingSchema = z.object({
  sensor_id: z.string().uuid(),
  timestamp: z.string(),
  voltage: z.number(),
  current: z.number(),
  temperature: z.number(),
  status_code: z.string().min(1)
});

const ingestSchema = z.object({
  readings: z.array(readingSchema).min(1).max(1000)
});

router.post('/', async (req: RequestWithUser, res, next) => {
  const startedAt = Date.now();

  try {
    const parsed = ingestSchema.parse(req.body);
    const batchId = randomUUID();

    incrementMetric('ingest_requests_total');
    incrementMetric('ingest_readings_total', parsed.readings.length);

    await pool.query(
      `
      INSERT INTO ingest_batches (id, received_at, reading_count)
      VALUES ($1, NOW(), $2)
      `,
      [batchId, parsed.readings.length]
    );

    const values: unknown[] = [];
    const placeholders: string[] = [];

    parsed.readings.forEach((reading, index) => {
      const base = index * 8;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, NOW())`
      );

      values.push(
        randomUUID(),
        reading.sensor_id,
        batchId,
        reading.timestamp,
        reading.voltage,
        reading.current,
        reading.temperature,
        reading.status_code
      );
    });

    await pool.query(
      `
      INSERT INTO readings (
        id,
        sensor_id,
        batch_id,
        reading_timestamp,
        voltage,
        current,
        temperature,
        status_code,
        created_at
      )
      VALUES ${placeholders.join(', ')}
      `,
      values
    );

    const durationMs = Date.now() - startedAt;
    observeTiming('ingest_response_ms', durationMs);

    logger.info('ingest_batch_persisted', {
      requestId: req.requestId,
      batchId,
      readingCount: parsed.readings.length,
      durationMs
    });

    res.status(202).json({
      accepted: true,
      batch_id: batchId,
      reading_count: parsed.readings.length,
      duration_ms: durationMs
    });
  } catch (error) {
    next(error);
  }
});

export default router;
