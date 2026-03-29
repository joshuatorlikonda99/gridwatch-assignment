import { AuthUser } from '../types';

export function buildZoneFilter(user: AuthUser, zoneColumn = 's.zone_id', startIndex = 1) {
  if (user.role === 'supervisor') {
    return { clause: 'TRUE', values: [] as unknown[] };
  }
  return {
    clause: `${zoneColumn} = ANY($${startIndex}::uuid[])`,
    values: [user.zoneIds]
  };
}
