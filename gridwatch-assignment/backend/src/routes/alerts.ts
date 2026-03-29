import { Router } from 'express';
import { pool } from '../db/pool';
import { deleteByPrefix, getCache, setCache } from '../services/cache';
import type { RequestWithUser } from '../types';
import { buildZoneFilter } from '../utils/sql';

const router = Router();

const SORT_COLUMNS: Record<string, string> = {
  created_at: 'a.created_at',
  severity: 'a.severity',
  status: 'a.status',
  sensor_key: 's.sensor_key',
  zone_name: 'z.name'
};

router.get('/', async (req: RequestWithUser, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size || 20)));
    const status = req.query.status ? String(req.query.status) : '';
    const severity = req.query.severity ? String(req.query.severity) : '';
    const zoneId = req.query.zone_id ? String(req.query.zone_id) : '';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const sortBy = SORT_COLUMNS[String(req.query.sort_by || 'created_at')] || 'a.created_at';
    const sortDir = String(req.query.sort_dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const cacheKey = `alerts:${req.user.id}:${JSON.stringify(req.query)}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const zoneFilter = buildZoneFilter(req.user, 'a.zone_id');

    const where: string[] = [zoneFilter.clause];
    const values: unknown[] = [...zoneFilter.values];

    if (status) {
      values.push(status);
      where.push(`a.status = $${values.length}`);
    }

    if (severity) {
      values.push(severity);
      where.push(`a.severity = $${values.length}`);
    }

    if (zoneId) {
      values.push(zoneId);
      where.push(`a.zone_id = $${values.length}`);
    }

    if (search) {
      values.push(`%${search}%`);
      where.push(
        `(s.sensor_key ILIKE $${values.length} OR z.name ILIKE $${values.length} OR COALESCE(u.name, '') ILIKE $${values.length})`
      );
    }

    const baseFrom = `
      FROM alerts a
      JOIN sensors s ON s.id = a.sensor_id
      JOIN zones z ON z.id = a.zone_id
      LEFT JOIN users u ON u.id = a.assigned_to
      WHERE ${where.join(' AND ')}
    `;

    const totalResult = await pool.query(
      `SELECT COUNT(*)::int AS total ${baseFrom}`,
      values
    );

    values.push(pageSize, (page - 1) * pageSize);

    const rowsResult = await pool.query(
      `
      SELECT
        a.*,
        s.sensor_key,
        s.label AS sensor_label,
        z.name AS zone_name,
        u.name AS assigned_name
      ${baseFrom}
      ORDER BY ${sortBy} ${sortDir}, a.id DESC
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
      data: rowsResult.rows
    };

    await setCache(cacheKey, response);
    res.json(response);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/transition', async (req: RequestWithUser, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const { to_status } = req.body as { to_status: 'acknowledged' | 'resolved' };
    const alertId = req.params.id;

    const alert = await pool.query(`SELECT * FROM alerts WHERE id = $1`, [alertId]);
    if (!alert.rows[0]) {
      return res.status(404).json({ message: 'Alert not found' });
    }

    const current = alert.rows[0].status as 'open' | 'acknowledged' | 'resolved';

    const valid =
      (current === 'open' && ['acknowledged', 'resolved'].includes(to_status)) ||
      (current === 'acknowledged' && to_status === 'resolved');

    if (!valid) {
      return res.status(400).json({ message: 'Invalid transition' });
    }

    const updated = await pool.query(
      `
      UPDATE alerts
      SET status = $2, updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [alertId, to_status]
    );

    await pool.query(
      `
      INSERT INTO alert_transition_log(alert_id, changed_by, from_status, to_status)
      VALUES($1, $2, $3, $4)
      `,
      [alertId, req.user.id, current, to_status]
    );

    await deleteByPrefix('alerts:');
    await deleteByPrefix('sensors:');
    await deleteByPrefix('history:');

    res.json(updated.rows[0]);
  } catch (error) {
    next(error);
  }
});

export default router;