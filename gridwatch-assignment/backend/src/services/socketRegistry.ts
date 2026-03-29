import { Server } from 'socket.io';

let io: Server | null = null;

export function setIo(server: Server) {
  io = server;
}

export function getIo() {
  if (!io) {
    throw new Error('Socket server not initialized');
  }
  return io;
}
