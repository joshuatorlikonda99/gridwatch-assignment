CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS zones (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('operator', 'supervisor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_zones (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  zone_id UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, zone_id)
);

CREATE TABLE IF NOT EXISTS sensors (
  id UUID PRIMARY KEY,
  sensor_key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  zone_id UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'healthy' CHECK (status IN ('healthy', 'warning', 'critical', 'silent')),
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sensor_rules (
  id UUID PRIMARY KEY,
  sensor_id UUID NOT NULL UNIQUE REFERENCES sensors(id) ON DELETE CASCADE,
  min_voltage NUMERIC,
  max_voltage NUMERIC,
  min_temperature NUMERIC,
  max_temperature NUMERIC,
  rate_change_percent NUMERIC,
  severity_threshold TEXT NOT NULL DEFAULT 'warning' CHECK (severity_threshold IN ('warning', 'critical')),
  severity_rate TEXT NOT NULL DEFAULT 'critical' CHECK (severity_rate IN ('warning', 'critical')),
  severity_silence TEXT NOT NULL DEFAULT 'warning' CHECK (severity_silence IN ('warning', 'critical')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ingest_batches (
  id UUID PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reading_count INT NOT NULL
);

CREATE TABLE IF NOT EXISTS readings (
  id UUID PRIMARY KEY,
  sensor_id UUID NOT NULL REFERENCES sensors(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES ingest_batches(id) ON DELETE SET NULL,
  reading_timestamp TIMESTAMPTZ NOT NULL,
  voltage NUMERIC NOT NULL,
  current NUMERIC NOT NULL,
  temperature NUMERIC NOT NULL,
  status_code TEXT NOT NULL,
  processed_at TIMESTAMPTZ,
  processing_error TEXT,
  processing_attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suppressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sensor_id UUID NOT NULL REFERENCES sensors(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS anomalies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sensor_id UUID NOT NULL REFERENCES sensors(id) ON DELETE CASCADE,
  reading_id UUID REFERENCES readings(id) ON DELETE SET NULL,
  zone_id UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('threshold_breach', 'rate_of_change_spike', 'pattern_absence')),
  severity TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
  message TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anomaly_id UUID NOT NULL REFERENCES anomalies(id) ON DELETE CASCADE,
  sensor_id UUID NOT NULL REFERENCES sensors(id) ON DELETE CASCADE,
  zone_id UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'resolved')),
  severity TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
  suppressed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS alert_transition_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS escalation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL UNIQUE REFERENCES alerts(id) ON DELETE CASCADE,
  escalated_to UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  escalated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sensors_zone_id ON sensors(zone_id);
CREATE INDEX IF NOT EXISTS idx_sensors_status ON sensors(status);
CREATE INDEX IF NOT EXISTS idx_sensors_last_seen_at ON sensors(last_seen_at);

CREATE INDEX IF NOT EXISTS idx_readings_sensor_time ON readings(sensor_id, reading_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_readings_processed_at ON readings(processed_at);
CREATE INDEX IF NOT EXISTS idx_readings_processing_attempts ON readings(processing_attempts);

CREATE INDEX IF NOT EXISTS idx_anomalies_sensor_detected ON anomalies(sensor_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_zone_status_created ON alerts(zone_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_sensor_id ON alerts(sensor_id);
CREATE INDEX IF NOT EXISTS idx_suppressions_sensor_window ON suppressions(sensor_id, start_time, end_time);

CREATE OR REPLACE FUNCTION notify_sensor_state_change()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM pg_notify(
    'sensor_state_change',
    json_build_object(
      'sensorId', NEW.id,
      'zoneId', NEW.zone_id,
      'status', NEW.status,
      'lastSeenAt', NEW.last_seen_at
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sensor_state_change ON sensors;

CREATE TRIGGER trg_sensor_state_change
AFTER UPDATE OF status, last_seen_at ON sensors
FOR EACH ROW
EXECUTE FUNCTION notify_sensor_state_change();