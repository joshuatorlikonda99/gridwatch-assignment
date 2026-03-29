import { AuthUser } from '../types';

export function scopedZoneCondition(user: AuthUser, zoneColumn = 'zone_id') {
  if (user.role === 'supervisor') {
    return { clause: 'TRUE', params: [] as string[] };
  }

  return {
    clause: `${zoneColumn} = ANY($1::uuid[])`,
    params: [user.zoneIds as unknown as string].flat()
  };
}
