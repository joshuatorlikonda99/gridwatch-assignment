import dotenv from 'dotenv';

dotenv.config();

export const env = {
  port: Number(process.env.PORT || 4000),
  databaseUrl:
    process.env.DATABASE_URL || 'postgresql://auth_user:user123@localhost:5435/auth_db',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  cacheTtlSeconds: Number(process.env.CACHE_TTL_SECONDS || 20),

  processingBatchSize: Number(process.env.PROCESSING_BATCH_SIZE || 500),
  workerIntervalMs: Number(process.env.WORKER_INTERVAL_MS || 1000),
  silenceCheckIntervalMs: Number(process.env.SILENCE_CHECK_INTERVAL_MS || 30000),
  escalationCheckIntervalMs: Number(process.env.ESCALATION_CHECK_INTERVAL_MS || 30000),
  readingRetryLimit: Number(process.env.READING_RETRY_LIMIT || 5),
  silenceThresholdSeconds: Number(process.env.SILENCE_THRESHOLD_SECONDS || 120),
  escalationDelaySeconds: Number(process.env.ESCALATION_DELAY_SECONDS || 300),

  logLevel: process.env.LOG_LEVEL || 'info'
};