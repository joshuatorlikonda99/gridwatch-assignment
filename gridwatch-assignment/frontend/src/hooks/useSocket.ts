import { useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import { API_URL } from '../api/client';

export function useSocket(
  auth: { role?: string; zoneIds?: string[] },
  handlers: Record<string, (payload: any) => void>
) {
  useEffect(() => {
    const socket: Socket = io(API_URL, {
      auth: {
        role: auth.role,
        zoneIds: auth.zoneIds || [],
      },
    });

    for (const [event, handler] of Object.entries(handlers)) {
      socket.on(event, handler);
    }

    return () => {
      socket.disconnect();
    };
  }, [auth.role, JSON.stringify(auth.zoneIds)]);
}