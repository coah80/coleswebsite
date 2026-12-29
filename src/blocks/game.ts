export const columns = 10;
export const rows = 18;
export const moves = ['left', 'right', 'down', 'turn', 'back', 'flip', 'drop', 'hold'] as const;
export type Move = typeof moves[number];
export type Input = [number, Move];
export type Square = { x: number; y: number };
export type Tile = { kind: number; angle: number; id: number };
export type Piece = { kind: number; angle: number; x: number; y: number };
export type LockHandler = (placed: number, position: number, at: number) => void;
export type PositionPicker = (kind: number, queue: readonly number[]) => number | null;

const patterns = [
  ['..3', '012', '...'],
  ['.3.', '012', '...'],
  ['0..', '123', '...'],
  ['....', '0123', '....', '....'],
  ['.23', '01.', '...'],
  ['03', '12'],
  ['01.', '.23', '...'],
];

const layouts = patterns.map(pattern => {
  const cells: Square[] = [];
  pattern.forEach((row, y) => [...row].forEach((value, x) => {
    if (value !== '.') cells[Number(value)] = { x, y };
  }));
  const rotations = [cells];
  while (rotations.length < 4) {
    rotations.push(rotations[rotations.length - 1].map(({ x, y }) => ({
      x: pattern.length - 1 - y, y: x,
    })));
  }
  return rotations;
});

export const shapes = [...layouts, layouts[1], layouts[2]];

export const blocks = (piece: Piece) => shapes[piece.kind][piece.angle];

export function randomInt(limit: number) {
  const max = 0x100000000 - (0x100000000 % limit);
  const buffer = new Uint32Array(1);
  let value = max;
  while (value >= max) {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  }
  return value % limit;
}

export function shuffleDeck() {
  const deck = shapes.map((_, index) => index);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const emptyRow = (): (Tile | null)[] => Array(columns).fill(null);
const offsets = [[0, 0], [-1, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [0, 1], [-2, 0], [2, 0], [0, -2]];
const lockTime = 480;
const maxMovesPerPiece = 80;
export const longKind = 3;

export function minReinsertPosition(kind: number, queue: readonly number[]) {
  if (kind === longKind) return 4;
  const longIndex = queue.indexOf(longKind);
  return longIndex >= 4 ? longIndex + 1 : 4;
}

type PendingOp = { type: 'lock'; kind: number } | { type: 'hold' };

export class Game {
  board = Array.from({ length: rows }, emptyRow);
  piece!: Piece;
  queue: number[] = [];
  positions: number[] = [];
  held: number | null = null;
  canHold = true;
  score = 0;
  lines = 0;
  streak = 0;
  placed = 0;
  now = 0;
  over = false;
  invalid = false;
  clear: { at: number; rows: number[]; points: number } | null = null;
  private confirmedQueue: number[];
  private pending: PendingOp[] = [];
  private stream: boolean;
  private onLock?: LockHandler;
  private pickPosition?: PositionPicker;
  private fallAt = 0;
  private lockAt = Infinity;
  private resets = 0;
  private movesOnPiece = 0;
  private deepest = 0;

  constructor(deck: number[], stream = false, onLock?: LockHandler, pickPosition?: PositionPicker) {
    this.stream = stream;
    this.onLock = onLock;
    this.pickPosition = pickPosition;
    this.confirmedQueue = deck.slice(1);
    this.queue = this.confirmedQueue.slice();
    this.spawn(deck[0]);
  }

  get level() {
    return Math.min(15, 1 + Math.floor(this.lines / 8));
  }

  get waiting() {
    return this.stream && this.pending.length >= 4;
  }

  private get interval() {
    return Math.max(55, Math.round(880 * 0.82 ** (this.level - 1)));
  }

  applyPosition(position: number) {
    const op = this.pending.shift();
    if (!op || op.type !== 'lock') return false;
    if (position < 4 || position > this.confirmedQueue.length) return false;
    this.positions.push(position);
    this.confirmedQueue.splice(position, 0, op.kind);
    this.confirmedQueue.shift();
    while (this.pending[0]?.type === 'hold') {
      this.pending.shift();
      this.confirmedQueue.shift();
    }
    this.queue = this.confirmedQueue.slice(this.pending.length);
    return true;
  }

  private nextPosition(kind: number) {
    const start = minReinsertPosition(kind, this.confirmedQueue);
    if (this.pickPosition) {
      const picked = this.pickPosition(kind, this.confirmedQueue);
      if (picked === null || !Number.isSafeInteger(picked) || picked < start || picked > this.confirmedQueue.length) {
        this.invalid = true;
        return start;
      }
      return picked;
    }
    return start + randomInt(this.confirmedQueue.length - start + 1);
  }

  goOffline() {
    if (!this.stream) return;
    this.stream = false;
    while (this.pending.length) {
      const op = this.pending.shift()!;
      if (op.type === 'lock') {
        const position = this.nextPosition(op.kind);
        this.positions.push(position);
        this.confirmedQueue.splice(position, 0, op.kind);
      }
      this.confirmedQueue.shift();
    }
    this.queue = this.confirmedQueue.slice();
  }

  private spawn(kind: number) {
    const width = 1 + Math.max(...shapes[kind][0].map(cell => cell.x));
    const x = Math.floor((columns - width) / 2);
    const y = -Math.min(...shapes[kind][0].map(cell => cell.y));
    this.piece = { x, y, kind, angle: 0 };
    this.resets = 0;
    this.movesOnPiece = 0;
    this.deepest = y;
    this.fallAt = this.now + this.interval;
    this.lockAt = Infinity;
    this.over = !this.fits(this.piece);
    if (!this.over) this.checkGround();
  }

  private fits(piece: Piece, dy = 0) {
    return blocks(piece).every(cell => {
      const x = piece.x + cell.x;
      const y = piece.y + cell.y + dy;
      return x >= 0 && x < columns && y >= 0 && y < rows && !this.board[y][x];
    });
  }

  landingY() {
    let distance = 0;
    while (this.fits(this.piece, distance + 1)) distance++;
    return this.piece.y + distance;
  }

  private checkGround() {
    if (this.fits(this.piece, 1)) {
      this.lockAt = Infinity;
      if (this.fallAt === Infinity) this.fallAt = this.now + this.interval;
    } else if (this.lockAt === Infinity) {
      this.lockAt = this.now + lockTime;
    }
  }

  private shift(next: Piece) {
    if (this.movesOnPiece >= maxMovesPerPiece || !this.fits(next)) return false;
    if (next.y < this.piece.y && this.resets >= 12) return false;
    this.piece = next;
    this.movesOnPiece++;
    if (this.lockAt !== Infinity && this.resets < 12) {
      this.resets++;
      this.lockAt = Infinity;
    }
    this.checkGround();
    return true;
  }

  private descend(y: number, reward: number) {
    this.score += reward * Math.max(0, y - this.deepest);
    this.deepest = Math.max(this.deepest, y);
    this.piece.y = y;
    this.fallAt = this.now + this.interval;
    this.checkGround();
  }

  private lock() {
    const { x, y, kind } = this.piece;
    this.placed++;
    const tile = { kind, angle: this.piece.angle, id: this.placed };
    for (const cell of blocks(this.piece)) {
      this.board[y + cell.y][x + cell.x] = tile;
    }

    const full: number[] = [];
    const kinds = new Set<number>();
    this.board = this.board.filter((row, index) => {
      if (row.some(cell => !cell)) return true;
      full.push(index);
      row.forEach(cell => kinds.add(cell!.kind));
      return false;
    });
    this.streak = full.length ? this.streak + 1 : 0;
    if (full.length) {
      const variety = Math.max(0, kinds.size - 3) * 20;
      const points = (full.length ** 2 * 100 + variety + (this.streak - 1) * 60) * this.level;
      this.clear = { at: this.now, rows: full, points };
      this.lines += full.length;
      this.score += points;
      this.board.unshift(...full.map(emptyRow));
    }
    this.canHold = true;
    if (this.stream) {
      const next = this.queue[0];
      this.pending.push({ type: 'lock', kind });
      this.queue = this.confirmedQueue.slice(this.pending.length);
      this.spawn(next);
    } else {
      const position = this.nextPosition(kind);
      this.positions.push(position);
      this.confirmedQueue.splice(position, 0, kind);
      const next = this.confirmedQueue.shift()!;
      this.queue = this.confirmedQueue.slice();
      this.spawn(next);
      this.onLock?.(this.placed, position, this.now);
    }
  }

  advance(time: number) {
    if (this.over || time < this.now) return;
    while (!this.over && Math.min(this.lockAt, this.fallAt) <= time) {
      if (this.lockAt <= this.fallAt && this.waiting) return;
      this.now = Math.min(this.lockAt, this.fallAt);
      if (this.lockAt <= this.fallAt) this.lock();
      else if (this.fits(this.piece, 1)) this.descend(this.piece.y + 1, 0);
      else this.fallAt = Infinity;
    }
    if (!this.over) this.now = time;
  }

  move(action: Move) {
    if (this.over) return false;
    const p = this.piece;
    switch (action) {
      case 'left':
      case 'right':
        return this.shift({ ...p, x: p.x + (action === 'left' ? -1 : 1) });
      case 'turn':
      case 'back':
      case 'flip': {
        const angle = (p.angle + (action === 'turn' ? 1 : action === 'back' ? 3 : 2)) % 4;
        return offsets.some(([dx, dy]) => this.shift({ ...p, x: p.x + dx, y: p.y + dy, angle }));
      }
      case 'down':
        if (this.movesOnPiece >= maxMovesPerPiece || !this.fits(p, 1)) return false;
        this.movesOnPiece++;
        this.descend(p.y + 1, 1);
        return true;
      case 'drop':
        if (this.waiting) return false;
        this.descend(this.landingY(), 2);
        this.lock();
        return true;
      case 'hold': {
        if (!this.canHold) return false;
        if (this.held === null && this.waiting) return false;
        let next: number;
        if (this.held !== null) {
          next = this.held;
        } else {
          next = this.queue[0];
          if (this.stream && this.pending.length > 0) {
            this.pending.push({ type: 'hold' });
            this.queue = this.confirmedQueue.slice(this.pending.length);
          } else {
            this.confirmedQueue.shift();
            this.queue = this.confirmedQueue.slice();
          }
        }
        this.held = p.kind;
        this.canHold = false;
        this.spawn(next);
        return true;
      }
    }
  }
}
