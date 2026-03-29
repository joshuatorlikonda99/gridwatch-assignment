import { pool } from '../db/pool';
import { env } from '../config/env';
import { incrementMetric, observeTiming } from './metrics';
import { logger } from '../utils/logger';

type ReadingRow = {
  id: string;
  sensor_id: string;
  reading_timestamp: string;
  voltage: number;
  current: number;
  temperature: number;
  status_code: string;
};

type SensorRule = {
  sensor_id: string;
  min_voltage: number | null;
  max_voltage: number | null;
  min_temperature: number | null;
  max_temperature: number | null;
  rate_change_percent: number | null;
  severity_threshold: 'warning' | 'critical';
  severity_rate: 'warning' | 'critical';
  severity_silence: 'warning' | 'critical';
};

let processingRunning = false;
let silenceRunning = false;
let escalationRunning = false;
let schemaEnsured = false;

async function ensureProcessingSchema() {
  if (schemaEnsured) return;

  await pool.query(`
    ALTER TABLE readings
    ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ NULL
  `);

  await pool.query(`
    ALTER TABLE readings
    ADD COLUMN IF NOT EXISTS processing_error TEXT NULL
  `);

  await pool.query(`
    ALTER TABLE readings
    ADD COLUMN IF NOT EXISTS processing_attempts INT NOT NULL DEFAULT 0
  `);

  await pool.query(`
    ALTER TABLE sensor_rules
    ADD COLUMN IF NOT EXISTS severity_silence TEXT NOT NULL DEFAULT 'warning'
  `);

  schemaEnsured = true;
}

async function setSensorStatus(
  sensorId: string,
  status: 'healthy' | 'warning' | 'critical' | 'silent'
) {
  await pool.query(
    `
    UPDATE sensors
    SET status = $2, updated_at = NOW()
    WHERE id = $1
    `,
    [sensorId, status]
  );
}

function percentDiff(currentValue: number, avg: number) {
  if (!avg || avg === 0) return 0;
  return Math.abs(((currentValue - avg) / avg) * 100);
}

async function getSensorRule(sensorId: string): Promise<SensorRule | null> {
  const result = await pool.query(
    `
    SELECT
      sensor_id,
      min_voltage,
      max_voltage,
      min_temperature,
      max_temperature,
      rate_change_percent,
      COALESCE(severity_threshold, 'warning') AS severity_threshold,
      COALESCE(severity_rate, 'critical') AS severity_rate,
      COALESCE(severity_silence, 'warning') AS severity_silence
    FROM sensor_rules
    WHERE sensor_id = $1
    LIMIT 1
    `,
    [sensorId]
  );

  return result.rows[0] || null;
}

async function recomputeSensorState(sensorId: string) {
  const sensorResult = await pool.query(
    `
    SELECT id, last_seen_at
    FROM sensors
    WHERE id = $1
    `,
    [sensorId]
  );

  if (!sensorResult.rows[0]) return;

  const sensor = sensorResult.rows[0];

  // Priority 1: critical alert
  const criticalAlert = await pool.query(
    `
    SELECT 1
    FROM alerts
    WHERE sensor_id = $1
      AND status IN ('open', 'acknowledged')
      AND suppressed = false
      AND severity = 'critical'
    LIMIT 1
    `,
    [sensorId]
  );

  if (criticalAlert.rows.length > 0) {
    await setSensorStatus(sensorId, 'critical');
    return;
  }

  // Priority 2: warning alert
  const warningAlert = await pool.query(
    `
    SELECT 1
    FROM alerts
    WHERE sensor_id = $1
      AND status IN ('open', 'acknowledged')
      AND suppressed = false
      AND severity = 'warning'
    LIMIT 1
    `,
    [sensorId]
  );

  if (warningAlert.rows.length > 0) {
    await setSensorStatus(sensorId, 'warning');
    return;
  }

  // Priority 3: silence
  const silenceCutoff = Date.now() - env.silenceThresholdSeconds * 1000;
  if (!sensor.last_seen_at || new Date(sensor.last_seen_at).getTime() < silenceCutoff) {
    await setSensorStatus(sensorId, 'silent');
    return;
  }

  // Priority 4: healthy
  await setSensorStatus(sensorId, 'healthy');
}

async function createAnomalyAndAlert(params: {
  sensorId: string;
  readingId: string | null;
  zoneId: string;
  ruleType: 'threshold_breach' | 'rate_of_change_spike' | 'pattern_absence';
  severity: 'warning' | 'critical';
  message: string;
  readingTimestamp?: string | null;
}) {
  const suppressionResult = await pool.query(
    `
    SELECT EXISTS(
      SELECT 1
      FROM suppressions
      WHERE sensor_id = $1
        AND start_time <= NOW()
        AND end_time >= NOW()
    ) AS suppressed
    `,
    [params.sensorId]
  );

  const suppressed = suppressionResult.rows[0]?.suppressed === true;

  const anomalyResult = await pool.query(
    `
    INSERT INTO anomalies (
      sensor_id,
      reading_id,
      zone_id,
      rule_type,
      severity,
      message,
      detected_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, NOW()))
    RETURNING id
    `,
    [
      params.sensorId,
      params.readingId,
      params.zoneId,
      params.ruleType,
      params.severity,
      params.message,
      params.readingTimestamp || null
    ]
  );

  const anomalyId = anomalyResult.rows[0].id;

  const assigneeResult = await pool.query(
    `
    SELECT u.id
    FROM user_zones uz
    JOIN users u ON u.id = uz.user_id
    WHERE uz.zone_id = $1
      AND u.role = 'operator'
    ORDER BY u.created_at ASC
    LIMIT 1
    `,
    [params.zoneId]
  );

  const assignedTo = assigneeResult.rows[0]?.id || null;

  await pool.query(
    `
    INSERT INTO alerts (
      anomaly_id,
      sensor_id,
      zone_id,
      assigned_to,
      status,
      severity,
      suppressed,
      created_at,
      updated_at
    )
    VALUES ($1, $2, $3, $4, 'open', $5, $6, NOW(), NOW())
    `,
    [anomalyId, params.sensorId, params.zoneId, assignedTo, params.severity, suppressed]
  );

  incrementMetric('alerts_created_total');
}

async function processSingleReading(reading: ReadingRow) {
  const sensorResult = await pool.query(
    `
    SELECT id, zone_id
    FROM sensors
    WHERE id = $1
    `,
    [reading.sensor_id]
  );

  if (!sensorResult.rows[0]) {
    throw new Error(`Sensor not found for reading ${reading.id}`);
  }

  const sensor = sensorResult.rows[0];
  const rule = await getSensorRule(sensor.id);

  await pool.query(
    `
    UPDATE sensors
    SET last_seen_at = $2, updated_at = NOW()
    WHERE id = $1
    `,
    [sensor.id, reading.reading_timestamp]
  );

  if (!rule) {
    await recomputeSensorState(sensor.id);
    return;
  }

  const voltageBreach =
    (rule.min_voltage !== null && Number(reading.voltage) < Number(rule.min_voltage)) ||
    (rule.max_voltage !== null && Number(reading.voltage) > Number(rule.max_voltage));

  const temperatureBreach =
    (rule.min_temperature !== null && Number(reading.temperature) < Number(rule.min_temperature)) ||
    (rule.max_temperature !== null && Number(reading.temperature) > Number(rule.max_temperature));

  if (voltageBreach || temperatureBreach) {
    await createAnomalyAndAlert({
      sensorId: sensor.id,
      readingId: reading.id,
      zoneId: sensor.zone_id,
      ruleType: 'threshold_breach',
      severity: rule.severity_threshold,
      message: `Threshold breach detected for sensor ${sensor.id}`,
      readingTimestamp: reading.reading_timestamp
    });
  }

  const prevReadingsResult = await pool.query(
    `
    SELECT voltage, temperature
    FROM readings
    WHERE sensor_id = $1
      AND id <> $2
    ORDER BY reading_timestamp DESC
    LIMIT 3
    `,
    [sensor.id, reading.id]
  );

  if (prevReadingsResult.rows.length === 3 && rule.rate_change_percent !== null) {
    const avgVoltage =
      prevReadingsResult.rows.reduce((sum, row) => sum + Number(row.voltage), 0) / 3;

    const avgTemperature =
      prevReadingsResult.rows.reduce((sum, row) => sum + Number(row.temperature), 0) / 3;

    const voltageDiff = percentDiff(Number(reading.voltage), avgVoltage);
    const tempDiff = percentDiff(Number(reading.temperature), avgTemperature);

    if (
      voltageDiff > Number(rule.rate_change_percent) ||
      tempDiff > Number(rule.rate_change_percent)
    ) {
      await createAnomalyAndAlert({
        sensorId: sensor.id,
        readingId: reading.id,
        zoneId: sensor.zone_id,
        ruleType: 'rate_of_change_spike',
        severity: rule.severity_rate,
        message: `Rate of change spike detected for sensor ${sensor.id}`,
        readingTimestamp: reading.reading_timestamp
      });
    }
  }

  await recomputeSensorState(sensor.id);
}

export async function processPendingReadings() {
  if (processingRunning) return;
  processingRunning = true;

  const startedAt = Date.now();

  try {
    await ensureProcessingSchema();

    const result = await pool.query(
      `
      SELECT r.*
      FROM readings r
      WHERE r.processed_at IS NULL
        AND COALESCE(r.processing_attempts, 0) < $1
      ORDER BY r.reading_timestamp ASC
      LIMIT $2
      `,
      [env.readingRetryLimit, env.processingBatchSize]
    );

    for (const reading of result.rows as ReadingRow[]) {
      try {
        await pool.query(
          `
          UPDATE readings
          SET processing_attempts = COALESCE(processing_attempts, 0) + 1
          WHERE id = $1
          `,
          [reading.id]
        );

        await processSingleReading(reading);

        await pool.query(
          `
          UPDATE readings
          SET processed_at = NOW(), processing_error = NULL
          WHERE id = $1
          `,
          [reading.id]
        );

        incrementMetric('reading_processing_success_total');
      } catch (error) {
        incrementMetric('reading_processing_failed_total');

        await pool.query(
          `
          UPDATE readings
          SET processing_error = $2
          WHERE id = $1
          `,
          [reading.id, error instanceof Error ? error.message : 'Unknown processing error']
        );

        logger.error('reading_processing_failed', {
          readingId: reading.id,
          error: error instanceof Error ? error.message : 'unknown'
        });
      }
    }
  } finally {
    observeTiming('worker_process_pending_readings_ms', Date.now() - startedAt);
    processingRunning = false;
  }
}

export async function detectSilentSensors() {
  if (silenceRunning) return;
  silenceRunning = true;

  const startedAt = Date.now();

  try {
    await ensureProcessingSchema();

    const staleSensors = await pool.query(
      `
      SELECT
        s.id,
        s.zone_id,
        COALESCE(sr.severity_silence, 'warning') AS severity_silence
      FROM sensors s
      LEFT JOIN sensor_rules sr ON sr.sensor_id = s.id
      WHERE s.last_seen_at IS NULL
         OR s.last_seen_at < NOW() - ($1 || ' seconds')::interval
      `,
      [String(env.silenceThresholdSeconds)]
    );

    for (const sensor of staleSensors.rows) {
      const existingAnomaly = await pool.query(
        `
        SELECT 1
        FROM anomalies
        WHERE sensor_id = $1
          AND rule_type = 'pattern_absence'
          AND detected_at > NOW() - INTERVAL '2 minutes'
        LIMIT 1
        `,
        [sensor.id]
      );

      if (existingAnomaly.rows.length === 0) {
        await createAnomalyAndAlert({
          sensorId: sensor.id,
          readingId: null,
          zoneId: sensor.zone_id,
          ruleType: 'pattern_absence',
          severity: sensor.severity_silence || 'warning',
          message: `Sensor ${sensor.id} has not reported in more than ${env.silenceThresholdSeconds} seconds`
        });

        incrementMetric('silent_sensors_detected_total');
      }

      await recomputeSensorState(sensor.id);
    }
  } finally {
    observeTiming('worker_detect_silent_sensors_ms', Date.now() - startedAt);
    silenceRunning = false;
  }
}

export async function escalateAlerts() {
  if (escalationRunning) return;
  escalationRunning = true;

  const startedAt = Date.now();

  try {
    const result = await pool.query(
      `
      SELECT a.id
      FROM alerts a
      WHERE a.severity = 'critical'
        AND a.status = 'open'
        AND a.suppressed = false
        AND a.created_at <= NOW() - ($1 || ' seconds')::interval
        AND NOT EXISTS (
          SELECT 1
          FROM escalation_log e
          WHERE e.alert_id = a.id
        )
      `,
      [String(env.escalationDelaySeconds)]
    );

    for (const alert of result.rows) {
      const supervisorResult = await pool.query(
        `
        SELECT id
        FROM users
        WHERE role = 'supervisor'
        ORDER BY created_at ASC
        LIMIT 1
        `
      );

      const supervisorId = supervisorResult.rows[0]?.id;
      if (!supervisorId) continue;

      await pool.query(
        `
        UPDATE alerts
        SET assigned_to = $2, updated_at = NOW()
        WHERE id = $1
        `,
        [alert.id, supervisorId]
      );

      await pool.query(
        `
        INSERT INTO escalation_log (alert_id, escalated_to, escalated_at)
        VALUES ($1, $2, NOW())
        `,
        [alert.id, supervisorId]
      );

      incrementMetric('alerts_escalated_total');
    }
  } finally {
    observeTiming('worker_escalate_alerts_ms', Date.now() - startedAt);
    escalationRunning = false;
  }
}