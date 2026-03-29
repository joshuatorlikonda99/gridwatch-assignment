import type { NextFunction, Response } from 'express';
import { pool } from '../db/pool';
import type { RequestWithUser } from '../types';

const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/meta/seed-users'
]);

function isPublicRequest(req: RequestWithUser) {
  if (PUBLIC_PATHS.has(req.path)) return true;

  // Ingest should not depend on operator header
  if (req.path.startsWith('/api/ingest')) return true;

  return false;
}

export async function attachUser(req: RequestWithUser, res: Response, next: NextFunction) {
  try {
    if (isPublicRequest(req)) {
      return next();
    }

    const userId = String(req.header('x-user-id') || '').trim();

    if (!userId) {
      return res.status(401).json({ message: 'Missing x-user-id header' });
    }

    const result = await pool.query(
      `
      SELECT
        u.id,
        u.role,
        COALESCE(array_agg(uz.zone_id) FILTER (WHERE uz.zone_id IS NOT NULL), '{}') AS zone_ids
      FROM users u
      LEFT JOIN user_zones uz ON uz.user_id = u.id
      WHERE u.id = $1
      GROUP BY u.id
      `,
      [userId]
    );

    if (!result.rows[0]) {
      return res.status(401).json({ message: 'Invalid user' });
    }

    req.user = {
      id: result.rows[0].id,
      role: result.rows[0].role,
      zoneIds: result.rows[0].zone_ids || []
    };

    next();
  } catch (error) {
    next(error);
  }
}