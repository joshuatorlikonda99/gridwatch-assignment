import type { Request } from 'express';

export type UserRole = 'operator' | 'supervisor';

export type AppUser = {
  id: string;
  role: UserRole;
  zoneIds: string[];
};

export type RequestWithUser = Request & {
  user?: AppUser;
  requestId?: string;
};
