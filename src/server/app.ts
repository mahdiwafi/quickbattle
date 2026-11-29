import { existsSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { Server } from 'socket.io';
import { Rooms } from './rooms.ts';
import { viewFor } from './views.ts';
import type { Action } from '../reduce.ts';

export interface AppOptions {
  rooms?: Rooms;
  corsOrigin?: string;
}

export function createApp(opts: AppOptions = {}) {
  // do not wait on live WebSocket connections when shutting down
  const app = Fastify({ logger: false, forceCloseConnections: true });
  const rooms = opts.rooms ?? new Rooms();
  const io = new Server(app.server, {
    cors: { origin: opts.corsOrigin ?? '*' },
  });

  // works from src/server (dev) and from dist/ (bundled)
  const publicDir = [
    path.resolve(import.meta.dirname, '../../public'),
    path.resolve(import.meta.dirname, '../public'),
    path.resolve(process.cwd(), 'public'),
  ].find((dir) => existsSync(path.join(dir, 'index.html'))) ?? path.resolve(process.cwd(), 'public');

  app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
    cacheControl: false,
    setHeaders(reply) {
      // @fastify/static v11 passes the Fastify reply, not the raw response.
      reply.header('Cache-Control', 'no-cache, max-age=0, must-revalidate');
    },
  });

  // A new value on every boot, so open tabs notice a redeploy and reload.
  const BUILD = process.env.BUILD_ID ?? new Date().toISOString().slice(11, 19);
  app.get('/version', async () => ({ build: BUILD }));
  app.get('/healthz', async () => ({ ok: true, build: BUILD }));

  app.get('/rooms/:code', async (req, reply) => {
    const room = rooms.get((req.params as { code: string }).code);
    if (!room) return reply.code(404).send({ error: 'room not found' });
    return {
      code: room.code,
      capacity: room.capacity,
      filled: room.seats.filter((s) => s !== null).length,
      started: room.state !== null,
    };
  });

  /** Push the current state, or tell the room it is back to waiting. */
  function broadcast(code: string): void {
    const room = rooms.get(code);
    for (const socket of io.sockets.sockets.values()) {
      const data = socket.data as { code?: string; seat?: number };
      if (data.code !== code || data.seat == null) continue;
      if (room?.state) socket.emit('state', viewFor(room.state, data.seat, room.names));
      else socket.emit('room:waiting');
    }
  }

  io.on('connection', (socket) => {
    const data = socket.data as { code?: string; seat?: number; guestId?: string };

    /** Leaving for another room must not leave a ghost seat behind. */
    function leaveCurrentRoom(exceptCode?: string): void {
      if (!data.code || data.code === exceptCode) return;
      const old = data.code;
      socket.leave(old);
      if (data.guestId) rooms.release(old, data.guestId);
      data.code = undefined;
      data.seat = undefined;
      broadcast(old);
    }

    socket.on('room:create', (payload: { capacity?: number; guestId?: string; name?: string }, ack) => {
      try {
        const capacity = payload?.capacity ?? 2;
        const guestId = payload?.guestId ?? `guest-${socket.id}`;
        leaveCurrentRoom();
        const room = rooms.create(capacity);
        const { seat } = rooms.join(room.code, guestId, payload?.name);
        data.code = room.code;
        data.seat = seat;
        data.guestId = guestId;
        socket.join(room.code);
        ack?.({ ok: true, code: room.code, seat });
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });

    socket.on('room:join', (payload: { code?: string; guestId?: string; name?: string }, ack) => {
      try {
        if (!payload?.code) throw new Error('code is required');
        const guestId = payload.guestId ?? `guest-${socket.id}`;
        leaveCurrentRoom(String(payload.code).toUpperCase());
        const { room, seat } = rooms.join(payload.code, guestId, payload.name);
        data.code = room.code;
        data.seat = seat;
        data.guestId = guestId;
        socket.join(room.code);
        ack?.({
          ok: true,
          code: room.code,
          seat,
          state: room.state ? viewFor(room.state, seat, room.names) : null,
        });
        broadcast(room.code);
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });

    socket.on('action', (payload: { action?: Action }, ack) => {
      try {
        if (!data.code || data.seat == null) throw new Error('join a room first');
        if (!payload?.action) throw new Error('action is required');
        rooms.act(data.code, data.seat, payload.action);
        broadcast(data.code);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });

    socket.on('disconnect', () => {
      if (!data.code || !data.guestId) return;
      // Only free the seat if no other socket with the same guest is still here.
      for (const other of io.sockets.sockets.values()) {
        const d = other.data as { code?: string; guestId?: string };
        if (d.code === data.code && d.guestId === data.guestId) return;
      }
      rooms.release(data.code, data.guestId);
      broadcast(data.code);
    });

    socket.on('view', (_payload, ack) => {
      const room = data.code ? rooms.get(data.code) : undefined;
      if (!room?.state || data.seat == null) {
        ack?.({ ok: false, error: 'no game' });
        return;
      }
      ack?.({ ok: true, state: viewFor(room.state, data.seat, room.names) });
    });
  });

  return { app, io, rooms };
}

export async function startServer(port = Number(process.env.PORT ?? 3000)) {
  const built = createApp();
  await built.app.listen({ port, host: '0.0.0.0' });
  return built;
}
