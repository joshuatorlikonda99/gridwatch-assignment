import { randomUUID } from 'crypto';
import { pool } from './pool';

async function waitForDb() {
  for (let i = 0; i < 30; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch {
      console.log(`Waiting for database... attempt ${i + 1}/30`);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw new Error('Database did not become ready in time');
}

async function seed() {
  await waitForDb();

  const existing = await pool.query(`SELECT COUNT(*)::int AS count FROM sensors`);
  if (existing.rows[0].count > 0) {
    console.log('Seed skipped: data already exists');
    return;
  }

  const zoneNorthId = randomUUID();
  const zoneSouthId = randomUUID();
  const zoneWestId = randomUUID();

  await pool.query(
    `
    INSERT INTO zones (id, name)
    VALUES
      ($1, 'North Grid'),
      ($2, 'South Grid'),
      ($3, 'West Grid')
    `,
    [zoneNorthId, zoneSouthId, zoneWestId]
  );

  const supervisorId = randomUUID();
  const operatorNorthId = randomUUID();
  const operatorSouthId = randomUUID();

  await pool.query(
    `
    INSERT INTO users (id, name, email, role)
    VALUES
      ($1, 'Sanjay Rao', 'sanjay@gridwatch.local', 'supervisor'),
      ($2, 'Asha Patel', 'asha@gridwatch.local', 'operator'),
      ($3, 'Rohan Mehta', 'rohan@gridwatch.local', 'operator')
    `,
    [supervisorId, operatorNorthId, operatorSouthId]
  );

  await pool.query(
    `
    INSERT INTO user_zones (user_id, zone_id)
    VALUES
      ($1, $2),
      ($1, $3),
      ($1, $4),
      ($5, $2),
      ($6, $3)
    `,
    [supervisorId, zoneNorthId, zoneSouthId, zoneWestId, operatorNorthId, operatorSouthId]
  );

  const now = new Date();
  const healthyTime = new Date(now.getTime() - 30 * 1000);
  const warningTime = new Date(now.getTime() - 45 * 1000);
  const criticalTime = new Date(now.getTime() - 60 * 1000);
  const silentTime = new Date(now.getTime() - 10 * 60 * 1000);

  for (let i = 1; i <= 1000; i++) {
    const sensorId = randomUUID();
    const zoneId = i % 3 === 1 ? zoneNorthId : i % 3 === 2 ? zoneSouthId : zoneWestId;
    const sensorKey = `SENSOR-${String(i).padStart(4, '0')}`;
    const label = `Substation ${i}`;

    const band =
      i <= 250 ? 'healthy' :
      i <= 500 ? 'warning' :
      i <= 750 ? 'critical' :
      'silent';

    const lastSeenAt =
      band === 'healthy' ? healthyTime :
      band === 'warning' ? warningTime :
      band === 'critical' ? criticalTime :
      silentTime;

    await pool.query(
      `
      INSERT INTO sensors (
        id, sensor_key, label, zone_id, status, last_seen_at, created_at, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
      `,
      [sensorId, sensorKey, label, zoneId, band, lastSeenAt]
    );

    await pool.query(
      `
      INSERT INTO sensor_rules (
        id, sensor_id, min_voltage, max_voltage, min_temperature, max_temperature,
        rate_change_percent, severity_threshold, severity_rate, severity_silence
      )
      VALUES ($1, $2, 210, 250, 0, 80, 20, 'warning', 'critical', 'warning')
      `,
      [randomUUID(), sensorId]
    );

    const timestamps = [
      new Date(lastSeenAt.getTime() - 30 * 60 * 1000),
      new Date(lastSeenAt.getTime() - 20 * 60 * 1000),
      new Date(lastSeenAt.getTime() - 10 * 60 * 1000),
      lastSeenAt
    ];

    const values =
      band === 'healthy'
        ? [
            { voltage: 229, current: 11, temperature: 43, status_code: 'OK' },
            { voltage: 230, current: 11, temperature: 44, status_code: 'OK' },
            { voltage: 231, current: 12, temperature: 45, status_code: 'OK' },
            { voltage: 228, current: 11, temperature: 42, status_code: 'OK' }
          ]
        : band === 'warning'
        ? [
            { voltage: 229, current: 11, temperature: 44, status_code: 'OK' },
            { voltage: 231, current: 11, temperature: 46, status_code: 'OK' },
            { voltage: 233, current: 12, temperature: 48, status_code: 'OK' },
            { voltage: 255, current: 12, temperature: 88, status_code: 'ALERT' }
          ]
        : band === 'critical'
        ? [
            { voltage: 229, current: 11, temperature: 44, status_code: 'OK' },
            { voltage: 230, current: 11, temperature: 45, status_code: 'OK' },
            { voltage: 232, current: 12, temperature: 47, status_code: 'OK' },
            { voltage: 410, current: 16, temperature: 120, status_code: 'ALERT' }
          ]
        : [
            { voltage: 229, current: 11, temperature: 44, status_code: 'OK' },
            { voltage: 230, current: 11, temperature: 45, status_code: 'OK' },
            { voltage: 231, current: 12, temperature: 46, status_code: 'OK' },
            { voltage: 228, current: 11, temperature: 42, status_code: 'OK' }
          ];

    const readingIds: string[] = [];

    for (let r = 0; r < 4; r++) {
      const readingId = randomUUID();
      readingIds.push(readingId);

      await pool.query(
        `
        INSERT INTO readings (
          id, sensor_id, reading_timestamp, voltage, current, temperature, status_code, processed_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        `,
        [
          readingId,
          sensorId,
          timestamps[r],
          values[r].voltage,
          values[r].current,
          values[r].temperature,
          values[r].status_code
        ]
      );
    }

    if (band !== 'healthy') {
      const anomalyId = randomUUID();
      const alertId = randomUUID();
      const assignee =
        zoneId === zoneNorthId ? operatorNorthId :
        zoneId === zoneSouthId ? operatorSouthId :
        null;

      await pool.query(
        `
        INSERT INTO anomalies (
          id, sensor_id, reading_id, zone_id, rule_type, severity, message, detected_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        `,
        [
          anomalyId,
          sensorId,
          band === 'silent' ? null : readingIds[3],
          zoneId,
          band === 'silent' ? 'pattern_absence' : 'threshold_breach',
          band === 'critical' ? 'critical' : 'warning',
          band === 'silent'
            ? `${sensorKey} has not reported in more than 2 minutes`
            : `${sensorKey} breached configured thresholds`
        ]
      );

      await pool.query(
        `
        INSERT INTO alerts (
          id, anomaly_id, sensor_id, zone_id, assigned_to, status, severity, suppressed, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, 'open', $6, false, NOW(), NOW())
        `,
        [
          alertId,
          anomalyId,
          sensorId,
          zoneId,
          assignee,
          band === 'critical' ? 'critical' : 'warning'
        ]
      );

      await pool.query(
        `
        INSERT INTO alert_transition_log (
          id, alert_id, changed_by, from_status, to_status, changed_at
        )
        VALUES ($1, $2, NULL, NULL, 'open', NOW())
        `,
        [randomUUID(), alertId]
      );
    }
  }

  console.log('Seed complete');
  console.log(`Supervisor: ${supervisorId}`);
  console.log(`Operator North: ${operatorNorthId}`);
  console.log(`Operator South: ${operatorSouthId}`);
}

seed()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });