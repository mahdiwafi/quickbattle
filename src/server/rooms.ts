import type { GameState } from '../state.ts';
import { createGame } from '../state.ts';
import type { Action } from '../reduce.ts';
import { reduce } from '../reduce.ts';

export interface Room {
  code: string;
  capacity: number;
  /** guestId per seat, null while free. */
  seats: (string | null)[];
  /** display name per seat, shown on the table. */
  names: (string | null)[];
  state: GameState | null;
  /** last join/action, used to sweep abandoned rooms. */
  updatedAt: number;
}

/** Rooms idle longer than this are dropped on the next create. */
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

function cleanName(name: string | undefined, fallback: string): string {
  const trimmed = (name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16);
  return trimmed || fallback;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(rand: () => number): string {
  let out = '';
  for (let i = 0; i < 5; i++) out += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  return out;
}

export interface RoomsOptions {
  seed?: (code: string) => string;
  rand?: () => number;
  now?: () => number;
}

export class Rooms {
  private rooms = new Map<string, Room>();
  private seedFor: (code: string) => string;
  private rand: () => number;
  private now: () => number;

  constructor(opts: RoomsOptions = {}) {
    this.seedFor = opts.seed ?? ((code) => `${code}:${Date.now()}`);
    this.rand = opts.rand ?? Math.random;
    this.now = opts.now ?? Date.now;
  }

  get(code: string): Room | undefined {
    if (typeof code !== 'string') return undefined;
    return this.rooms.get(code.toUpperCase());
  }

  /** Drop rooms that nobody has touched for ROOM_TTL_MS. */
  private sweep(): void {
    const now = this.now();
    for (const [code, room] of this.rooms) {
      if (now - room.updatedAt > ROOM_TTL_MS) this.rooms.delete(code);
    }
  }

  create(capacity: number): Room {
    this.sweep();
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 8) {
      throw new Error('capacity must be a whole number 2..8');
    }
    let code = randomCode(this.rand);
    while (this.rooms.has(code)) code = randomCode(this.rand);
    const room: Room = {
      code,
      capacity,
      seats: Array.from({ length: capacity }, () => null),
      names: Array.from({ length: capacity }, () => null),
      state: null,
      updatedAt: this.now(),
    };
    this.rooms.set(code, room);
    return room;
  }

  /** Assign a seat (or reattach a returning guest) and start the game when full. */
  join(code: string, guestId: string, name?: string): { room: Room; seat: number } {
    const room = this.get(code);
    if (!room) throw new Error('room not found');

    const existing = room.seats.indexOf(guestId);
    if (existing >= 0) {
      if (name) room.names[existing] = cleanName(name, `Player ${existing + 1}`);
      return { room, seat: existing };
    }

    room.updatedAt = this.now();
    const free = room.seats.indexOf(null);
    if (free < 0) {
      throw new Error(`room is full (${room.seats.length}/${room.seats.length} seats)`);
    }
    room.seats[free] = guestId;
    room.names[free] = cleanName(name, `Player ${free + 1}`);

    if (room.seats.every((s) => s !== null) && !room.state) {
      room.state = createGame(this.seedFor(room.code), room.capacity);
    }
    return { room, seat: free };
  }

  /** Free a seat held by a guest who left. Seats only lock once a move is made. */
  release(code: string, guestId: string): void {
    const room = this.get(code);
    if (!room) return;
    const started = room.state !== null;
    if (started && room.state!.log.length > 0) return; // game in progress
    const seat = room.seats.indexOf(guestId);
    if (seat < 0) return;
    room.seats[seat] = null;
    room.names[seat] = null;
    if (started) room.state = null; // re-deal when the room refills
    if (room.seats.every((s) => s === null)) this.rooms.delete(room.code);
  }

  act(code: string, seat: number, action: Action): GameState {
    const room = this.get(code);
    if (!room) throw new Error('room not found');
    if (!room.state) throw new Error('the game has not started yet');
    if (room.seats[seat] === null) throw new Error('seat is empty');
    room.state = reduce(room.state, action, seat);
    room.updatedAt = this.now();
    return room.state;
  }
}
