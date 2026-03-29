import { Router } from 'express';
import { pool } from '../db/pool';
import { deleteByPrefix } from '../services/cache';
import type { RequestWithUser } from '../types';
import { buildZoneFilter } from '../utils/sql';

const router = Router();

router.post('/', async (req: RequestWithUser, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const { sensor_key, start_time, end_time, reason } = req.body;
    const zoneFilter = buildZoneFilter(req.user, 's.zone_id');

    const sensor = await pool.query(
      `
      SELECT s.id
      FROM sensors s
      WHERE ${zoneFilter.clause}
        AND s.sensor_key = $${zoneFilter.values.length + 1}
      `,
      [...zoneFilter.values, sensor_key]
    );

    if (!sensor.rows[0]) {
      return res.status(404).json({ message: 'Sensor not found or not accessible' });
    }

    const created = await pool.query(
      `
      INSERT INTO suppressions(sensor_id, created_by, start_time, end_time, reason)
      VALUES($1, $2, $3, $4, $5)
      RETURNING *
      `,
      [sensor.rows[0].id, req.user.id, start_time, end_time, reason || null]
    );

    await deleteByPrefix('sensors:');
    await deleteByPrefix('alerts:');
    await deleteByPrefix('history:');

    res.status(201).json(created.rows[0]);
  } catch (error) {
    next(error);
  }
});

export default router;