import cors from 'cors';
import express from 'express';
import http from 'http';
import { env } from './config/env';
import { pool } from './db/pool';
import { attachUser } from './middleware/auth';
import { requestContext } from './middleware/requestContext';
import alertsRouter from './routes/alerts';
import ingestRouter from './routes/ingest';
import metaRouter from './routes/meta';
import sensorsRouter from './routes/sensors';
import suppressionsRouter from './routes/suppressions';
import { initCache } from './services/cache';
import { initSocket } from './socket';
import {
  detectSilentSensors,
  escalateAlerts,
  processPendingReadings
} from './services/processingService';
import { logger } from './utils/logger';

const app = express();
const server = http.createServer(app);
const io = initSocket(server);

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(requestContext);
app.use(attachUser);

app.use('/api/meta', metaRouter);
app.use('/api/ingest', ingestRouter);
app.use('/api/alerts', alertsRouter);
app.use('/api/sensors', sensorsRouter);
app.use('/api/suppressions', suppressionsRouter);

app.get('/api/health', async (_req, res) => {
  const result = await pool.query('SELECT NOW()');
  res.json({ ok: true, time: result.rows[0].now });
});

app.use((error: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error('unhandled_request_error', {
    path: req.path,
    method: req.method,
    error: error.message
  });

  res.status(500).json({ message: error.message });
});

async function listenPgNotifications() {
  const client = await pool.connect();
  await client.query('LISTEN sensor_state_change');

  client.on('notification', (msg) => {
    if (!msg.payload) return;
    const payload = JSON.parse(msg.payload);
    io.to(`zone:${payload.zoneId}`).emit('sensor.state.changed', payload);
    io.to('supervisor').emit('sensor.state.changed', payload);
  });

  logger.info('pg_notifications_listener_ready');
}

function startWorkers() {
  setInterval(() => {
    processPendingReadings().catch((error) => {
      logger.error('process_pending_readings_crashed', { error: error.message });
    });
  }, env.workerIntervalMs);

  setInterval(() => {
    detectSilentSensors().catch((error) => {
      logger.error('detect_silent_sensors_crashed', { error: error.message });
    });
  }, env.silenceCheckIntervalMs);

  setInterval(() => {
    escalateAlerts().catch((error) => {
      logger.error('escalate_alerts_crashed', { error: error.message });
    });
  }, env.escalationCheckIntervalMs);
}

server.listen(env.port, async () => {
  await initCache();
  await listenPgNotifications();
  startWorkers();

  logger.info('gridwatch_backend_started', {
    port: env.port,
    workerIntervalMs: env.workerIntervalMs,
    silenceCheckIntervalMs: env.silenceCheckIntervalMs,
    escalationCheckIntervalMs: env.escalationCheckIntervalMs
  });
});

