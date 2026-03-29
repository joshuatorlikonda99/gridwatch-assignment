import { createClient, type RedisClientType } from 'redis';
import { env } from '../config/env';
import { logger } from '../utils/logger';

type CacheValue = string;

const memoryCache = new Map<string, { value: CacheValue; expiresAt: number }>();

let redisClient: RedisClientType | null = null;
let redisEnabled = false;
let redisUnavailableLogged = false;
let redisInitAttempted = false;

function logRedisFallbackOnce(error?: unknown) {
  if (redisUnavailableLogged) return;
  redisUnavailableLogged = true;

  logger.warn('redis_unavailable_using_memory_cache', {
    redisUrl: env.redisUrl,
    error: error instanceof Error ? error.message : 'redis not available'
  });
}

export async function initCache() {
  if (redisInitAttempted) return;
  redisInitAttempted = true;

  try {
    redisClient = createClient({
      url: env.redisUrl,
      socket: {
        reconnectStrategy: false
      }
    });

    redisClient.on('error', (error) => {
      redisEnabled = false;
      logRedisFallbackOnce(error);
    });

    await redisClient.connect();
    redisEnabled = true;

    logger.info('redis_connected', {
      redisUrl: env.redisUrl
    });
  } catch (error) {
    redisEnabled = false;
    redisClient = null;
    logRedisFallbackOnce(error);
  }
}

export async function getCache(key: string) {
  if (redisEnabled && redisClient) {
    try {
      return await redisClient.get(key);
    } catch (error) {
      redisEnabled = false;
      logRedisFallbackOnce(error);
    }
  }

  const entry = memoryCache.get(key);
  if (!entry) return null;

  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }

  return entry.value;
}

export async function setCache(key: string, value: unknown, ttlSeconds = env.cacheTtlSeconds) {
  const serialized = JSON.stringify(value);

  if (redisEnabled && redisClient) {
    try {
      await redisClient.set(key, serialized, { EX: ttlSeconds });
      return;
    } catch (error) {
      redisEnabled = false;
      logRedisFallbackOnce(error);
    }
  }

  memoryCache.set(key, {
    value: serialized,
    expiresAt: Date.now() + ttlSeconds * 1000
  });
}

export async function deleteByPrefix(prefix: string) {
  if (redisEnabled && redisClient) {
    try {
      const keys = await redisClient.keys(`${prefix}*`);
      if (keys.length > 0) {
        await redisClient.del(keys);
      }
      return;
    } catch (error) {
      redisEnabled = false;
      logRedisFallbackOnce(error);
    }
  }

  for (const key of memoryCache.keys()) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
}