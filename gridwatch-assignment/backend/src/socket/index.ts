import { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { setIo } from '../services/socketRegistry';

export function initSocket(server: HttpServer) {
  const io = new Server(server, {
    cors: {
      origin: '*'
    }
  });

  io.on('connection', (socket) => {
    const role = socket.handshake.auth.role;
    const zoneIds = socket.handshake.auth.zoneIds || [];

    if (role === 'supervisor') {
      socket.join('supervisor');
    }

    for (const zoneId of zoneIds) {
      socket.join(`zone:${zoneId}`);
    }
  });

  setIo(io);
  return io;
}
