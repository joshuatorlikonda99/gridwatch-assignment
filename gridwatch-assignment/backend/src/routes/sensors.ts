import { Router } from 'express';
import { pool } from '../db/pool';
import { deleteByPrefix, getCache, setCache } from '../services/cache';
import type { RequestWithUser } from '../types';
import { buildZoneFilter } from '../utils/sql';
import { env } from '../config/env';

const router = Router();

const SENSOR_SORT_COLUMNS: Record<string, string> = {
  sensor_key: 'sensor_key',
  zone_name: 'zone_name',
  status: 'status',
  last_seen_at: 'last_seen_at',
  created_at: 'created_at'
};

function buildStatusExpr() {
  return `
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM alerts a1
        WHERE a1.sensor_id = s.id
          AND a1.status IN ('open', 'acknowledged')
          AND a1.suppressed = false
          AND a1.severity = 'critical'
      )
      THEN 'critical'
      WHEN EXISTS (
        SELECT 1
        FROM alerts a2
        WHERE a2.sensor_id = s.id
          AND a2.status IN ('open', 'acknowledged')
          AND a2.suppressed = false
          AND a2.severity = 'warning'
      )
      THEN 'warning'
      WHEN s.last_seen_at IS NULL
        OR s.last_seen_at < NOW() - (${env.silenceThresholdSeconds} || ' seconds')::interval
      THEN 'silent'
      ELSE 'healthy'
    END
  `;
}

router.get('/', async (req: RequestWithUser, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size || 24)));
    const q = req.query.q ? String(req.query.q).trim() : '';
    const status = req.query.status ? String(req.query.status).trim().toLowerCase() : '';
    const zoneId = req.query.zone_id ? String(req.query.zone_id) : '';
    const suppressed = req.query.suppressed ? String(req.query.suppressed) : '';
    const sortBy = SENSOR_SORT_COLUMNS[String(req.query.sort_by || 'sensor_key')] || 'sensor_key';
    const sortDir = String(req.query.sort_dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const cacheKey = `sensors:${req.user.id}:${JSON.stringify(req.query)}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const zoneFilter = buildZoneFilter(req.user, 's.zone_id');
    const values: unknown[] = [...zoneFilter.values];
    const where: string[] = [zoneFilter.clause];

    if (q) {
      values.push(`%${q}%`);
      where.push(
        `(s.sensor_key ILIKE $${values.length} OR s.label ILIKE $${values.length} OR z.name ILIKE $${values.length})`
      );
    }

    if (zoneId) {
      values.push(zoneId);
      where.push(`s.zone_id = $${values.length}`);
    }

    const suppressionExpr = `
      EXISTS(
        SELECT 1
        FROM suppressions sp
        WHERE sp.sensor_id = s.id
          AND sp.start_time <= NOW()
          AND sp.end_time >= NOW()
      )
    `;

    if (suppressed === 'true') {
      where.push(suppressionExpr);
    } else if (suppressed === 'false') {
      where.push(`NOT ${suppressionExpr}`);
    }

    const statusExpr = buildStatusExpr();

    const scopedBase = `
      FROM sensors s
      JOIN zones z ON z.id = s.zone_id
      WHERE ${where.join(' AND ')}
    `;

    const filteredBase = `
      FROM (
        SELECT
          s.id,
          s.sensor_key,
          s.label,
          s.zone_id,
          z.name AS zone_name,
          s.last_seen_at,
          s.created_at,
          ${suppressionExpr} AS suppressed,
          ${statusExpr} AS status
        ${scopedBase}
      ) sensor_rows
      WHERE 1=1
      ${status ? `AND sensor_rows.status = $${values.length + 1}` : ''}
    `;

    const filteredValues = [...values];
    if (status) {
      filteredValues.push(status);
    }

    const totalResult = await pool.query(
      `SELECT COUNT(*)::int AS total ${filteredBase}`,
      filteredValues
    );

    const rowValues = [...filteredValues, pageSize, (page - 1) * pageSize];

    const rowsResult = await pool.query(
      `
      SELECT *
      ${filteredBase}
      ORDER BY ${sortBy} ${sortDir}, id ASC
      LIMIT $${rowValues.length - 1}
      OFFSET $${rowValues.length}
      `,
      rowValues
    );

    const summaryResult = await pool.query(
      `
      SELECT sensor_rows.status, COUNT(*)::int AS count
      FROM (
        SELECT ${statusExpr} AS status
        ${scopedBase}
      ) sensor_rows
      GROUP BY sensor_rows.status
      `,
      values
    );

    const summary: Record<string, number> = {
      healthy: 0,
      warning: 0,
      critical: 0,
      silent: 0
    };

    for (const row of summaryResult.rows) {
      summary[row.status] = row.count;
    }

    const response = {
      page,
      pageSize,
      total: totalResult.rows[0].total,
      totalPages: Math.max(1, Math.ceil(totalResult.rows[0].total / pageSize)),
      summary,
      data: rowsResult.rows
    };

    await setCache(cacheKey, response);
    res.json(response);
  } catch (error) {
    next(error);
  }
});

router.get('/:id/history', async (req: RequestWithUser, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const { from, to } = req.query as Record<string, string>;
    const sensorKey = req.params.id;
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.page_size || 100)));
    const sortDir = String(req.query.sort_dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const cacheKey = `history:${req.user.id}:${sensorKey}:${JSON.stringify(req.query)}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const zoneFilter = buildZoneFilter(req.user, 's.zone_id');
    const values: unknown[] = [...zoneFilter.values, sensorKey, from, to];
    const idx = zoneFilter.values.length;

    const totalResult = await pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM sensors s
      JOIN readings r ON r.sensor_id = s.id
      WHERE ${zoneFilter.clause}
        AND s.sensor_key = $${idx + 1}
        AND r.reading_timestamp BETWEEN $${idx + 2} AND $${idx + 3}
      `,
      values
    );

    values.push(pageSize, (page - 1) * pageSize);

    const result = await pool.query(
      `
      SELECT
        r.id,
        r.reading_timestamp,
        r.voltage,
        r.current,
        r.temperature,
        r.status_code,
        EXISTS(SELECT 1 FROM anomalies a WHERE a.reading_id = r.id) AS triggered_anomaly,
        COALESCE(
          json_agg(
            DISTINCT jsonb_build_object(
              'anomaly_id', a.id,
              'rule_type', a.rule_type,
              'severity', a.severity,
              'message', a.message,
              'alert_id', al.id
            )
          ) FILTER (WHERE a.id IS NOT NULL),
          '[]'::json
        ) AS anomalies
      FROM sensors s
      JOIN readings r ON r.sensor_id = s.id
      LEFT JOIN anomalies a ON a.reading_id = r.id
      LEFT JOIN alerts al ON al.anomaly_id = a.id
      WHERE ${zoneFilter.clause}
        AND s.sensor_key = $${idx + 1}
        AND r.reading_timestamp BETWEEN $${idx + 2} AND $${idx + 3}
      GROUP BY r.id
      ORDER BY r.reading_timestamp ${sortDir}
      LIMIT $${values.length - 1}
      OFFSET $${values.length}
      `,
      values
    );

    const response = {
      page,
      pageSize,
      total: totalResult.rows[0].total,
      totalPages: Math.max(1, Math.ceil(totalResult.rows[0].total / pageSize)),
      data: result.rows
    };

    await setCache(cacheKey, response, 15);
    res.json(response);
  } catch (error) {
    next(error);
  }
});

router.get('/meta/zones/list', async (req: RequestWithUser, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const zoneFilter = buildZoneFilter(req.user, 'z.id');
    const result = await pool.query(
      `
      SELECT z.id, z.name
      FROM zones z
      WHERE ${zoneFilter.clause}
      ORDER BY z.name ASC
      `,
      zoneFilter.values
    );

    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});

router.post('/cache/invalidate', async (_req, res, next) => {
  try {
    await deleteByPrefix('alerts:');
    await deleteByPrefix('sensors:');
    await deleteByPrefix('history:');
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

export default router;