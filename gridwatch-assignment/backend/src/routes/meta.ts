import { Router } from 'express';
import { pool } from '../db/pool';
import { getMetricsSnapshot } from '../services/metrics';
import type { RequestWithUser } from '../types';

const router = Router();

router.get('/me', async (req: RequestWithUser, res, next) => {
  try {
    const result = await pool.query(
      `
      SELECT
        u.id,
        u.name,
        u.email,
        u.role,
        COALESCE(array_agg(uz.zone_id) FILTER (WHERE uz.zone_id IS NOT NULL), '{}') AS "zoneIds"
      FROM users u
      LEFT JOIN user_zones uz ON uz.user_id = u.id
      WHERE u.id = $1
      GROUP BY u.id
      `,
      [req.user!.id]
    );

    if (!result.rows[0]) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

router.get('/seed-users', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `
      SELECT id, name, email, role
      FROM users
      ORDER BY
        CASE role WHEN 'supervisor' THEN 0 ELSE 1 END,
        name ASC
      `
    );

    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});

router.get('/metrics', async (_req, res) => {
  res.json(getMetricsSnapshot());
});

export default router;